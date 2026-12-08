//! Terrace Resolver: an open-source outcome resolution layer for Solana prediction markets.
//!
//! A set of independent reporters (API-Football readers, an AI judge, a Chainlink CRE
//! workflow) vote on a question's outcome. Once `quorum` reporters agree, the outcome is
//! *proposed* and an on-chain dispute window opens. Anyone can dispute by posting a bond;
//! a disputed question goes to an escalation round whose quorum answer is final. If nobody
//! disputes, anyone can finalize once the window closes.
//!
//! Markets read a `Question` account directly: owner == this program, `state == FINAL`,
//! then `outcome`. No CPI needed.
//!
//! Any API can be a reporter. A reporter is an ed25519 key: it can vote by signing a
//! transaction (`vote`), arrive through Chainlink CRE (`on_report`), or sign a small
//! attestation off chain that anyone relays (`submit_attestation`). The attestation path
//! means a data provider, an exchange's settlement feed, another oracle network or a
//! TEE needs only a signing key: no Solana wallet, no SOL, no program of its own.
//! If no quorum forms long after the event, `void_stale` refunds everyone instead of
//! leaving markets stuck.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::sysvar::instructions as ix_sysvar;
use anchor_lang::system_program;

declare_id!("Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja");

pub const MAX_REPORTERS: usize = 8;
pub const MAX_RULE: usize = 600;

pub const KIND_FIXTURE: u8 = 0;
pub const KIND_BINARY: u8 = 1;
pub const KIND_NUMERIC: u8 = 2;

pub const STATE_OPEN: u8 = 0;
pub const STATE_PROPOSED: u8 = 1;
pub const STATE_DISPUTED: u8 = 2;
pub const STATE_FINAL: u8 = 3;

pub const YES: u64 = 1;
pub const NO: u64 = 2;
pub const VOID: u64 = u64::MAX;
pub const SCORE_FLAG: u64 = 1 << 32;

/// Domain tag of a signed attestation. The signed message is
/// `ATTEST_DOMAIN || program id || question || round (u8) || outcome (u64 LE)`: 92 bytes,
/// bound to one question and one voting round, so it can't be replayed elsewhere.
/// The native Ed25519 signature-verify program.
pub const ED25519_PROGRAM: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");

pub const ATTEST_DOMAIN: &[u8; 19] = b"TERRACE_RESOLVER_V1";
pub const ATTEST_LEN: usize = 19 + 32 + 32 + 1 + 8;

/// A question with no settled answer this long after `not_before` can be voided by anyone,
/// so every market on it refunds rather than staying locked.
pub const STALE_AFTER: i64 = 7 * 24 * 60 * 60;

pub fn attestation_message(question: &Pubkey, round: u8, outcome: u64) -> [u8; ATTEST_LEN] {
    let mut m = [0u8; ATTEST_LEN];
    m[..19].copy_from_slice(ATTEST_DOMAIN);
    m[19..51].copy_from_slice(crate::ID.as_ref());
    m[51..83].copy_from_slice(question.as_ref());
    m[83] = round;
    m[84..].copy_from_slice(&outcome.to_le_bytes());
    m
}

/// Decodes a fixture outcome into (home, away). None for VOID or malformed.
pub fn decode_score(outcome: u64) -> Option<(u8, u8)> {
    if outcome == VOID || outcome & SCORE_FLAG == 0 {
        return None;
    }
    Some((((outcome >> 8) & 0xff) as u8, (outcome & 0xff) as u8))
}

pub fn fixture_question_id(fixture_id: u64) -> [u8; 32] {
    let mut id = [0u8; 32];
    id[0] = b'f';
    id[1] = b'x';
    id[2..10].copy_from_slice(&fixture_id.to_le_bytes());
    id
}

#[program]
pub mod terrace_resolver {
    use super::*;

    pub fn init_config(
        ctx: Context<InitConfig>,
        reporters: Vec<Pubkey>,
        quorum: u8,
        dispute_window: i64,
        dispute_bond: u64,
    ) -> Result<()> {
        check_reporters(&reporters, quorum)?;
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.reporters = reporters;
        c.quorum = quorum;
        c.dispute_window = dispute_window;
        c.dispute_bond = dispute_bond;
        c.treasury = ctx.accounts.admin.key();
        c.question_count = 0;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn set_reporters(ctx: Context<AdminOnly>, reporters: Vec<Pubkey>, quorum: u8) -> Result<()> {
        check_reporters(&reporters, quorum)?;
        let c = &mut ctx.accounts.config;
        c.reporters = reporters;
        c.quorum = quorum;
        emit!(ReportersSet { reporters: c.reporters.clone(), quorum });
        Ok(())
    }

    pub fn set_params(
        ctx: Context<AdminOnly>,
        dispute_window: i64,
        dispute_bond: u64,
        treasury: Pubkey,
    ) -> Result<()> {
        require!(dispute_window >= 0, ResolverError::BadParams);
        let c = &mut ctx.accounts.config;
        c.dispute_window = dispute_window;
        c.dispute_bond = dispute_bond;
        c.treasury = treasury;
        Ok(())
    }

    pub fn upsert_fixture(
        ctx: Context<UpsertFixture>,
        fixture_id: u64,
        league: u32,
        season: u16,
        home: u32,
        away: u32,
        kickoff: i64,
    ) -> Result<()> {
        require!(
            ctx.accounts.config.reporters.contains(&ctx.accounts.reporter.key()),
            ResolverError::NotReporter
        );
        let f = &mut ctx.accounts.fixture;
        f.fixture_id = fixture_id;
        f.league = league;
        f.season = season;
        f.home = home;
        f.away = away;
        f.kickoff = kickoff;
        f.updated_at = Clock::get()?.unix_timestamp;
        f.bump = ctx.bumps.fixture;
        emit!(FixtureUpserted { fixture_id, kickoff });
        Ok(())
    }

    pub fn create_question(
        ctx: Context<CreateQuestion>,
        id: [u8; 32],
        kind: u8,
        fixture_id: u64,
        not_before: i64,
        rule: String,
    ) -> Result<()> {
        require!(kind <= KIND_NUMERIC, ResolverError::BadParams);
        require!(rule.len() <= MAX_RULE, ResolverError::RuleTooLong);
        if kind == KIND_FIXTURE {
            require!(id == fixture_question_id(fixture_id), ResolverError::BadParams);
        }
        let now = Clock::get()?.unix_timestamp;
        let q = &mut ctx.accounts.question;
        q.id = id;
        q.creator = ctx.accounts.payer.key();
        q.kind = kind;
        q.fixture_id = fixture_id;
        q.not_before = not_before;
        q.created_at = now;
        q.rule = rule;
        q.state = STATE_OPEN;
        q.round = 0;
        q.votes = Vec::new();
        q.outcome = 0;
        q.proposed_at = 0;
        q.finalized_at = 0;
        q.disputer = Pubkey::default();
        q.bond = 0;
        q.bump = ctx.bumps.question;
        let config = &mut ctx.accounts.config;
        config.question_count += 1;
        emit!(QuestionCreated { question: q.key(), id, kind, fixture_id, not_before });
        Ok(())
    }

    pub fn vote(ctx: Context<Vote>, outcome: u64) -> Result<()> {
        let a = ctx.accounts;
        record_vote(
            &a.config,
            &mut a.question,
            a.reporter.key(),
            outcome,
            &a.disputer.to_account_info(),
            &a.treasury.to_account_info(),
        )
    }

    /// Chainlink CRE receiver. The Keystone Forwarder verifies the DON's signatures, then calls
    /// this with its per-receiver PDA as signer. That PDA is registered as one reporter, so a
    /// CRE workflow's vote counts exactly like any other reporter's.
    /// `report` = borsh(CreVote { outcome: u64 }); accounts after the two forwarder accounts:
    /// config, question, disputer, treasury.
    pub fn on_report(ctx: Context<OnReport>, _metadata: Vec<u8>, report: Vec<u8>) -> Result<()> {
        let a = ctx.accounts;
        let forwarder_program = *a.state.owner;
        let (expected, _) = Pubkey::find_program_address(
            &[b"forwarder", a.state.key().as_ref(), crate::ID.as_ref()],
            &forwarder_program,
        );
        require_keys_eq!(a.forwarder_authority.key(), expected, ResolverError::NotReporter);
        let vote = CreVote::try_from_slice(&report).map_err(|_| error!(ResolverError::BadOutcome))?;
        record_vote(
            &a.config,
            &mut a.question,
            expected,
            vote.outcome,
            &a.disputer.to_account_info(),
            &a.treasury.to_account_info(),
        )
    }

    /// Any API as a reporter. The transaction carries an Ed25519 signature-verify instruction
    /// (right before this one) over `attestation_message(question, round, outcome)`; the
    /// signing key must be a registered reporter. Anyone can relay it and pay the fee.
    pub fn submit_attestation(ctx: Context<SubmitAttestation>, outcome: u64) -> Result<()> {
        let a = ctx.accounts;
        let expected = attestation_message(&a.question.key(), a.question.round, outcome);
        let signer = verified_ed25519_signer(&a.instructions.to_account_info(), &expected)?;
        record_vote(
            &a.config,
            &mut a.question,
            signer,
            outcome,
            &a.disputer.to_account_info(),
            &a.treasury.to_account_info(),
        )
    }

    /// Liveness: if reporters never agree (an API dies, a match is abandoned and nobody
    /// reports), anyone can settle the question as VOID a week after it was due, and every
    /// market on it refunds. A pending dispute bond goes back to the disputer.
    pub fn void_stale(ctx: Context<VoidStale>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let q = &mut ctx.accounts.question;
        require!(
            q.state == STATE_OPEN || q.state == STATE_DISPUTED,
            ResolverError::NotVoting
        );
        require!(now >= q.not_before + STALE_AFTER, ResolverError::TooEarly);
        let bond = q.bond;
        if bond > 0 {
            require_keys_eq!(ctx.accounts.disputer.key(), q.disputer, ResolverError::BadParams);
            q.bond = 0;
            let from = q.to_account_info();
            **from.try_borrow_mut_lamports()? -= bond;
            **ctx.accounts.disputer.to_account_info().try_borrow_mut_lamports()? += bond;
        }
        q.state = STATE_FINAL;
        q.outcome = VOID;
        q.finalized_at = now;
        emit!(Finalized { question: q.key(), outcome: VOID, disputed: false });
        Ok(())
    }

    pub fn dispute(ctx: Context<Dispute>) -> Result<()> {
        let config = &ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp;
        let q = &ctx.accounts.question;
        require!(q.state == STATE_PROPOSED, ResolverError::NotProposed);
        require!(now < q.proposed_at + config.dispute_window, ResolverError::WindowClosed);
        let bond = config.dispute_bond;
        if bond > 0 {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer {
                        from: ctx.accounts.disputer.to_account_info(),
                        to: ctx.accounts.question.to_account_info(),
                    },
                ),
                bond,
            )?;
        }
        let q = &mut ctx.accounts.question;
        q.state = STATE_DISPUTED;
        q.round += 1;
        q.votes.clear();
        q.disputer = ctx.accounts.disputer.key();
        q.bond = bond;
        emit!(Disputed { question: q.key(), disputer: q.disputer, proposed: q.outcome, bond });
        Ok(())
    }

    pub fn finalize(ctx: Context<Finalize>) -> Result<()> {
        let config = &ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp;
        let q = &mut ctx.accounts.question;
        require!(q.state == STATE_PROPOSED, ResolverError::NotProposed);
        require!(now >= q.proposed_at + config.dispute_window, ResolverError::WindowOpen);
        q.state = STATE_FINAL;
        q.finalized_at = now;
        emit!(Finalized { question: q.key(), outcome: q.outcome, disputed: false });
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize)]
pub struct CreVote {
    pub outcome: u64,
}

fn record_vote<'info>(
    config: &ResolverConfig,
    q: &mut Account<'info, Question>,
    reporter: Pubkey,
    outcome: u64,
    disputer: &AccountInfo<'info>,
    treasury: &AccountInfo<'info>,
) -> Result<()> {
    require!(config.reporters.contains(&reporter), ResolverError::NotReporter);
    let now = Clock::get()?.unix_timestamp;
    require!(
        q.state == STATE_OPEN || q.state == STATE_DISPUTED,
        ResolverError::NotVoting
    );
    require!(now >= q.not_before, ResolverError::TooEarly);
    if q.kind == KIND_BINARY {
        require!(outcome == YES || outcome == NO || outcome == VOID, ResolverError::BadOutcome);
    }
    if q.kind == KIND_FIXTURE {
        require!(outcome == VOID || outcome & SCORE_FLAG != 0, ResolverError::BadOutcome);
    }
    // Drop votes from reporters that were removed since, then replace this reporter's vote.
    q.votes.retain(|v| config.reporters.contains(&v.reporter) && v.reporter != reporter);
    q.votes.push(VoteRecord { reporter, outcome });
    emit!(Voted { question: q.key(), reporter, outcome, round: q.round });

    let agreeing = q.votes.iter().filter(|v| v.outcome == outcome).count();
    if agreeing < config.quorum as usize {
        return Ok(());
    }
    if q.state == STATE_OPEN {
        q.state = STATE_PROPOSED;
        q.outcome = outcome;
        q.proposed_at = now;
        emit!(Proposed { question: q.key(), outcome, closes_at: now + config.dispute_window });
        return Ok(());
    }
    // Escalation round: final. Settle the dispute bond.
    let disputed_outcome = q.outcome;
    q.state = STATE_FINAL;
    q.outcome = outcome;
    q.finalized_at = now;
    let bond = q.bond;
    q.bond = 0;
    if bond > 0 {
        require_keys_eq!(disputer.key(), q.disputer, ResolverError::BadParams);
        require_keys_eq!(treasury.key(), config.treasury, ResolverError::BadParams);
        let to = if outcome != disputed_outcome { disputer } else { treasury };
        let from = q.to_account_info();
        **from.try_borrow_mut_lamports()? -= bond;
        **to.try_borrow_mut_lamports()? += bond;
    }
    emit!(Finalized { question: q.key(), outcome, disputed: true });
    Ok(())
}

/// The instruction right before this one must be a single-signature Ed25519 verify whose
/// key, signature and message all live in its own data, and whose message is `expected`.
/// The runtime has already checked the signature; this returns the key that signed.
fn verified_ed25519_signer(instructions: &AccountInfo, expected: &[u8]) -> Result<Pubkey> {
    let current = ix_sysvar::load_current_index_checked(instructions)? as usize;
    require!(current > 0, ResolverError::BadAttestation);
    let ix = ix_sysvar::load_instruction_at_checked(current - 1, instructions)?;
    require_keys_eq!(ix.program_id, ED25519_PROGRAM, ResolverError::BadAttestation);
    let d = &ix.data;
    // [count u8, pad u8, then per signature 7 x u16: sig_off, sig_ix, pk_off, pk_ix, msg_off, msg_len, msg_ix]
    require!(d.len() >= 16 && d[0] == 1, ResolverError::BadAttestation);
    let u = |i: usize| u16::from_le_bytes([d[i], d[i + 1]]);
    let (pk_off, msg_off, msg_len) = (u(6) as usize, u(10) as usize, u(12) as usize);
    // every piece must come from this same instruction (index u16::MAX)
    require!(
        u(4) == u16::MAX && u(8) == u16::MAX && u(14) == u16::MAX,
        ResolverError::BadAttestation
    );
    require!(
        d.len() >= pk_off + 32 && d.len() >= msg_off + msg_len,
        ResolverError::BadAttestation
    );
    require!(&d[msg_off..msg_off + msg_len] == expected, ResolverError::BadAttestation);
    Ok(Pubkey::try_from(&d[pk_off..pk_off + 32]).map_err(|_| error!(ResolverError::BadAttestation))?)
}

fn check_reporters(reporters: &[Pubkey], quorum: u8) -> Result<()> {
    require!(
        !reporters.is_empty() && reporters.len() <= MAX_REPORTERS,
        ResolverError::BadParams
    );
    require!(quorum >= 1 && quorum as usize <= reporters.len(), ResolverError::BadParams);
    Ok(())
}

#[account]
#[derive(InitSpace)]
pub struct ResolverConfig {
    pub admin: Pubkey,
    #[max_len(8)]
    pub reporters: Vec<Pubkey>,
    pub quorum: u8,
    pub dispute_window: i64,
    pub dispute_bond: u64,
    pub treasury: Pubkey,
    pub question_count: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Fixture {
    pub fixture_id: u64,
    pub league: u32,
    pub season: u16,
    pub home: u32,
    pub away: u32,
    pub kickoff: i64,
    pub updated_at: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct VoteRecord {
    pub reporter: Pubkey,
    pub outcome: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Question {
    pub id: [u8; 32],
    pub creator: Pubkey,
    pub kind: u8,
    pub fixture_id: u64,
    pub not_before: i64,
    pub created_at: i64,
    pub state: u8,
    pub round: u8,
    pub outcome: u64,
    pub proposed_at: i64,
    pub finalized_at: i64,
    pub disputer: Pubkey,
    pub bond: u64,
    pub bump: u8,
    #[max_len(8)]
    pub votes: Vec<VoteRecord>,
    #[max_len(600)]
    pub rule: String,
}

impl Question {
    pub fn is_final(&self) -> bool {
        self.state == STATE_FINAL
    }
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(init, payer = admin, space = 8 + ResolverConfig::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, ResolverConfig>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, ResolverConfig>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(fixture_id: u64)]
pub struct UpsertFixture<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, ResolverConfig>,
    #[account(
        init_if_needed,
        payer = reporter,
        space = 8 + Fixture::INIT_SPACE,
        seeds = [b"fixture", fixture_id.to_le_bytes().as_ref()],
        bump
    )]
    pub fixture: Account<'info, Fixture>,
    #[account(mut)]
    pub reporter: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(id: [u8; 32])]
pub struct CreateQuestion<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, ResolverConfig>,
    #[account(
        init,
        payer = payer,
        space = 8 + Question::INIT_SPACE,
        seeds = [b"question", id.as_ref()],
        bump
    )]
    pub question: Account<'info, Question>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Vote<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, ResolverConfig>,
    #[account(mut, seeds = [b"question", question.id.as_ref()], bump = question.bump)]
    pub question: Account<'info, Question>,
    pub reporter: Signer<'info>,
    /// CHECK: only paid when an escalation round overturns the proposal; checked against question.disputer.
    #[account(mut)]
    pub disputer: UncheckedAccount<'info>,
    /// CHECK: receives a forfeited bond; checked against config.treasury.
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct OnReport<'info> {
    /// CHECK: the Keystone Forwarder's state account; its owner is the forwarder program.
    pub state: UncheckedAccount<'info>,
    /// PDA ["forwarder", state, this program] of the forwarder program, signed by its CPI.
    pub forwarder_authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, ResolverConfig>,
    #[account(mut, seeds = [b"question", question.id.as_ref()], bump = question.bump)]
    pub question: Account<'info, Question>,
    /// CHECK: checked against question.disputer when a bond is paid.
    #[account(mut)]
    pub disputer: UncheckedAccount<'info>,
    /// CHECK: checked against config.treasury when a bond is paid.
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SubmitAttestation<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, ResolverConfig>,
    #[account(mut, seeds = [b"question", question.id.as_ref()], bump = question.bump)]
    pub question: Account<'info, Question>,
    /// CHECK: checked against question.disputer when a bond is paid.
    #[account(mut)]
    pub disputer: UncheckedAccount<'info>,
    /// CHECK: checked against config.treasury when a bond is paid.
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,
    /// CHECK: the instructions sysvar, read to find the Ed25519 verify instruction.
    #[account(address = ix_sysvar::ID)]
    pub instructions: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct VoidStale<'info> {
    #[account(mut, seeds = [b"question", question.id.as_ref()], bump = question.bump)]
    pub question: Account<'info, Question>,
    /// CHECK: gets a pending dispute bond back; checked against question.disputer.
    #[account(mut)]
    pub disputer: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Dispute<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, ResolverConfig>,
    #[account(mut, seeds = [b"question", question.id.as_ref()], bump = question.bump)]
    pub question: Account<'info, Question>,
    #[account(mut)]
    pub disputer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Finalize<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, ResolverConfig>,
    #[account(mut, seeds = [b"question", question.id.as_ref()], bump = question.bump)]
    pub question: Account<'info, Question>,
}

#[event]
pub struct ReportersSet {
    pub reporters: Vec<Pubkey>,
    pub quorum: u8,
}
#[event]
pub struct FixtureUpserted {
    pub fixture_id: u64,
    pub kickoff: i64,
}
#[event]
pub struct QuestionCreated {
    pub question: Pubkey,
    pub id: [u8; 32],
    pub kind: u8,
    pub fixture_id: u64,
    pub not_before: i64,
}
#[event]
pub struct Voted {
    pub question: Pubkey,
    pub reporter: Pubkey,
    pub outcome: u64,
    pub round: u8,
}
#[event]
pub struct Proposed {
    pub question: Pubkey,
    pub outcome: u64,
    pub closes_at: i64,
}
#[event]
pub struct Disputed {
    pub question: Pubkey,
    pub disputer: Pubkey,
    pub proposed: u64,
    pub bond: u64,
}
#[event]
pub struct Finalized {
    pub question: Pubkey,
    pub outcome: u64,
    pub disputed: bool,
}

#[error_code]
pub enum ResolverError {
    #[msg("Not a reporter")]
    NotReporter,
    #[msg("Bad parameters")]
    BadParams,
    #[msg("Rule too long")]
    RuleTooLong,
    #[msg("Question is not taking votes")]
    NotVoting,
    #[msg("Too early to resolve")]
    TooEarly,
    #[msg("Outcome not valid for this question kind")]
    BadOutcome,
    #[msg("Question has no proposed outcome")]
    NotProposed,
    #[msg("Dispute window has closed")]
    WindowClosed,
    #[msg("Dispute window is still open")]
    WindowOpen,
    #[msg("Missing or invalid signed attestation")]
    BadAttestation,
}

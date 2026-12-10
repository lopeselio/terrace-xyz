//! Terrace: social football predictions on Solana.
//!
//! Test dollars (tUSD), pari-mutuel markets on fans' takes and on fixtures, 1v1 challenges,
//! a weekly accumulator pot, leagues with gameweek picks (optionally sealed until kickoff)
//! and member governance. Every outcome comes from a Terrace Resolver `Question`; nothing
//! here is settled by a market's creator.

use anchor_lang::prelude::*;
use solana_sha256_hasher::hashv;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount, Transfer};
use terrace_resolver::{
    decode_score, Fixture, Question, KIND_BINARY, KIND_FIXTURE, NO, VOID, YES,
};

declare_id!("G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7");

pub const USD_DECIMALS: u8 = 6;
pub const FAUCET_CAP: u64 = 1_000 * 1_000_000;
pub const WEEK: i64 = 604_800;
pub const PARLAY_GRACE: i64 = 2 * 86_400;
pub const PARLAY_FALLBACK: i64 = 7 * 86_400;
/// Late Switch: one changed pick allowed up to this long after that match kicks off (open leagues).
pub const LATE_SWITCH: i64 = 15 * 60;
/// Shield: one shielded acca per this many weeks per fan.
pub const SHIELD_EVERY: u32 = 4;
/// A sealed entry still unopened this long after its gameweek locked scores zero, so the prize can pay.
pub const SEALED_FALLBACK: i64 = 7 * 86_400;

pub const TAKE: u8 = 0;
pub const RESULT: u8 = 1;
pub const OVER25: u8 = 2;
pub const BTTS: u8 = 3;

#[program]
pub mod terrace {
    use super::*;

    // ---------- setup & money ----------

    pub fn init_game(ctx: Context<InitGame>, minter: Pubkey, reveal_authority: Pubkey) -> Result<()> {
        let g = &mut ctx.accounts.game;
        g.admin = ctx.accounts.admin.key();
        g.minter = minter;
        g.reveal_authority = reveal_authority;
        g.usd_mint = ctx.accounts.usd_mint.key();
        g.bump = ctx.bumps.game;
        g.mint_auth_bump = ctx.bumps.mint_auth;
        Ok(())
    }

    pub fn set_roles(ctx: Context<SetRoles>, minter: Pubkey, reveal_authority: Pubkey) -> Result<()> {
        let g = &mut ctx.accounts.game;
        g.minter = minter;
        g.reveal_authority = reveal_authority;
        Ok(())
    }

    /// Test dollars for a new fan. Only the onboarding server (minter) can call it, capped per fan.
    pub fn faucet(ctx: Context<Faucet>, amount: u64) -> Result<()> {
        let c = &mut ctx.accounts.claim;
        c.user = ctx.accounts.user.key();
        c.total = c.total.checked_add(amount).ok_or(TerraceError::Math)?;
        require!(c.total <= FAUCET_CAP, TerraceError::FaucetCap);
        let seeds: &[&[u8]] = &[b"mint_auth", &[ctx.accounts.game.mint_auth_bump]];
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.usd_mint.to_account_info(),
                    to: ctx.accounts.user_usd.to_account_info(),
                    authority: ctx.accounts.mint_auth.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        emit!(Funded { user: c.user, amount });
        Ok(())
    }

    // ---------- markets ----------

    pub fn create_market(
        ctx: Context<CreateMarket>,
        kind: u8,
        closes_at: i64,
        sealed: bool,
        room: u64,
        text: String,
    ) -> Result<()> {
        require!(kind <= BTTS, TerraceError::BadParams);
        require!(text.len() <= 200, TerraceError::TooLong);
        let now = Clock::get()?.unix_timestamp;
        let q = &ctx.accounts.question;
        require!(closes_at > now, TerraceError::Closed);
        require!(closes_at <= q.not_before, TerraceError::BadParams);
        require!(!q.is_final(), TerraceError::BadParams);
        if kind == TAKE {
            require!(q.kind == KIND_BINARY, TerraceError::WrongQuestion);
        } else {
            require!(q.kind == KIND_FIXTURE, TerraceError::WrongQuestion);
            // Standard markets close exactly at kickoff.
            let f = ctx.accounts.fixture.as_ref().ok_or(TerraceError::BadParams)?;
            require!(f.fixture_id == q.fixture_id, TerraceError::WrongQuestion);
            require!(closes_at == f.kickoff, TerraceError::BadParams);
        }
        let g = &mut ctx.accounts.game;
        let m = &mut ctx.accounts.market;
        m.id = g.market_count;
        g.market_count += 1;
        m.creator = ctx.accounts.creator.key();
        m.question = q.key();
        m.fixture_id = q.fixture_id;
        m.kind = kind;
        m.outcomes = if kind == RESULT { 3 } else { 2 };
        m.closes_at = closes_at;
        m.sealed = sealed;
        m.room = room;
        m.text = text;
        m.pools = [0; 3];
        m.sealed_pool = 0;
        m.bettors = 0;
        m.created_at = now;
        m.bump = ctx.bumps.market;
        emit!(MarketCreated {
            market: m.key(),
            id: m.id,
            creator: m.creator,
            question: m.question,
            fixture_id: m.fixture_id,
            kind,
            room,
        });
        Ok(())
    }

    pub fn bet(ctx: Context<Bet>, side: u8, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(now < m.closes_at, TerraceError::Closed);
        require!(side < m.outcomes, TerraceError::BadParams);
        require!(amount > 0, TerraceError::BadParams);
        pay_in(&ctx.accounts.token_program, &ctx.accounts.user_usd, &ctx.accounts.vault, &ctx.accounts.user, amount)?;
        let p = &mut ctx.accounts.position;
        if p.user == Pubkey::default() {
            p.market = m.key();
            p.user = ctx.accounts.user.key();
            m.bettors += 1;
        }
        p.stakes[side as usize] += amount;
        m.pools[side as usize] += amount;
        emit!(BetPlaced { market: m.key(), user: p.user, side, amount, pools: m.pools });
        Ok(())
    }

    /// A pick nobody can see until kickoff. `ciphertext` is the side + salt sealed to the
    /// reveal authority's X25519 key; `commitment = sha256([side] ++ salt)`.
    pub fn bet_sealed(ctx: Context<Bet>, amount: u64, commitment: [u8; 32], ciphertext: Vec<u8>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        require!(m.sealed, TerraceError::BadParams);
        require!(now < m.closes_at, TerraceError::Closed);
        require!(amount > 0 && ciphertext.len() <= 128, TerraceError::BadParams);
        let p = &mut ctx.accounts.position;
        require!(
            p.commitment == [0u8; 32] || p.commitment == commitment,
            TerraceError::AlreadySealed
        );
        pay_in(&ctx.accounts.token_program, &ctx.accounts.user_usd, &ctx.accounts.vault, &ctx.accounts.user, amount)?;
        if p.user == Pubkey::default() {
            p.market = m.key();
            p.user = ctx.accounts.user.key();
            m.bettors += 1;
        }
        p.commitment = commitment;
        p.sealed_stake += amount;
        m.sealed_pool += amount;
        emit!(SealedBet { market: m.key(), user: p.user, amount, commitment, ciphertext });
        Ok(())
    }

    pub fn reveal(ctx: Context<Reveal>, side: u8, salt: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &mut ctx.accounts.market;
        let p = &mut ctx.accounts.position;
        let signer = ctx.accounts.signer.key();
        require!(
            signer == ctx.accounts.game.reveal_authority || signer == p.user,
            TerraceError::Unauthorized
        );
        require!(now >= m.closes_at, TerraceError::NotYet);
        require!(p.sealed_stake > 0, TerraceError::BadParams);
        require!(side < m.outcomes, TerraceError::BadParams);
        require!(hashv(&[&[side][..], &salt[..]]).to_bytes() == p.commitment, TerraceError::BadReveal);
        let amount = p.sealed_stake;
        p.sealed_stake = 0;
        p.stakes[side as usize] += amount;
        m.sealed_pool -= amount;
        m.pools[side as usize] += amount;
        emit!(Revealed { market: m.key(), user: p.user, side, amount });
        Ok(())
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let m = &ctx.accounts.market;
        let q = &ctx.accounts.question;
        require_keys_eq!(q.key(), m.question, TerraceError::WrongQuestion);
        require!(q.is_final(), TerraceError::NotYet);
        let p = &mut ctx.accounts.position;
        require!(!p.claimed, TerraceError::AlreadyClaimed);
        let total: u64 = m.pools.iter().sum();
        let staked: u64 = p.stakes.iter().sum();
        let payout = match winning_side(m.kind, q.outcome) {
            Some(w) if m.pools[w as usize] > 0 => {
                let won = p.stakes[w as usize] as u128 * total as u128 / m.pools[w as usize] as u128;
                won as u64 + p.sealed_stake
            }
            _ => staked + p.sealed_stake,
        };
        p.claimed = true;
        if payout > 0 {
            let id = m.id.to_le_bytes();
            let seeds: &[&[u8]] = &[b"market", &id, &[m.bump]];
            pay_out(&ctx.accounts.token_program, &ctx.accounts.vault, &ctx.accounts.user_usd, &m.to_account_info(), seeds, payout)?;
        }
        emit!(Claimed { market: m.key(), user: p.user, payout });
        Ok(())
    }

    // ---------- 1v1 challenges ----------

    pub fn create_duel(
        ctx: Context<CreateDuel>,
        side: u8,
        stake: u64,
        opponent: Pubkey,
        message: String,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let m = &ctx.accounts.market;
        require!(now < m.closes_at, TerraceError::Closed);
        require!(side < m.outcomes && stake > 0, TerraceError::BadParams);
        require!(message.len() <= 140, TerraceError::TooLong);
        pay_in(&ctx.accounts.token_program, &ctx.accounts.user_usd, &ctx.accounts.escrow, &ctx.accounts.challenger, stake)?;
        let g = &mut ctx.accounts.game;
        let d = &mut ctx.accounts.duel;
        d.id = g.duel_count;
        g.duel_count += 1;
        d.challenger = ctx.accounts.challenger.key();
        d.opponent = opponent;
        d.market = m.key();
        d.side = side;
        d.stake = stake;
        d.accepted = false;
        d.settled = false;
        d.message = message;
        d.created_at = now;
        d.bump = ctx.bumps.duel;
        emit!(DuelCreated { duel: d.key(), id: d.id, challenger: d.challenger, opponent, market: d.market, side, stake });
        Ok(())
    }

    pub fn accept_duel(ctx: Context<AcceptDuel>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let d = &mut ctx.accounts.duel;
        let me = ctx.accounts.opponent.key();
        require!(!d.accepted && !d.settled, TerraceError::BadParams);
        require!(now < ctx.accounts.market.closes_at, TerraceError::Closed);
        require!(me != d.challenger, TerraceError::Unauthorized);
        require!(d.opponent == Pubkey::default() || d.opponent == me, TerraceError::Unauthorized);
        pay_in(&ctx.accounts.token_program, &ctx.accounts.user_usd, &ctx.accounts.escrow, &ctx.accounts.opponent, d.stake)?;
        d.opponent = me;
        d.accepted = true;
        emit!(DuelAccepted { duel: d.key(), opponent: me });
        Ok(())
    }

    pub fn cancel_duel(ctx: Context<CancelDuel>) -> Result<()> {
        let d = &mut ctx.accounts.duel;
        require!(!d.accepted && !d.settled, TerraceError::BadParams);
        d.settled = true;
        let id = d.id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"duel", &id, &[d.bump]];
        pay_out(&ctx.accounts.token_program, &ctx.accounts.escrow, &ctx.accounts.user_usd, &d.to_account_info(), seeds, d.stake)?;
        emit!(DuelSettled { duel: d.key(), winner: Pubkey::default(), payout: d.stake });
        Ok(())
    }

    /// Permissionless once the market's question is final: winner takes both stakes,
    /// a void result refunds both.
    pub fn claim_duel(ctx: Context<ClaimDuel>) -> Result<()> {
        let m = &ctx.accounts.market;
        let q = &ctx.accounts.question;
        require_keys_eq!(q.key(), m.question, TerraceError::WrongQuestion);
        require!(q.is_final(), TerraceError::NotYet);
        let d = &mut ctx.accounts.duel;
        require!(d.accepted && !d.settled, TerraceError::BadParams);
        d.settled = true;
        let id = d.id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"duel", &id, &[d.bump]];
        let info = d.to_account_info();
        let tp = &ctx.accounts.token_program;
        let (winner, payout) = match winning_side(m.kind, q.outcome) {
            Some(w) => {
                let (to, who) = if w == d.side {
                    (&ctx.accounts.challenger_usd, d.challenger)
                } else {
                    (&ctx.accounts.opponent_usd, d.opponent)
                };
                pay_out(tp, &ctx.accounts.escrow, to, &info, seeds, d.stake * 2)?;
                (who, d.stake * 2)
            }
            None => {
                pay_out(tp, &ctx.accounts.escrow, &ctx.accounts.challenger_usd, &info, seeds, d.stake)?;
                pay_out(tp, &ctx.accounts.escrow, &ctx.accounts.opponent_usd, &info, seeds, d.stake)?;
                (Pubkey::default(), d.stake)
            }
        };
        emit!(DuelSettled { duel: d.key(), winner, payout });
        Ok(())
    }

    // ---------- accumulators (weekly pot) ----------

    pub fn place_parlay<'info>(
        ctx: Context<'_, '_, 'info, 'info, PlaceParlay<'info>>,
        week: u32,
        legs: Vec<Leg>,
        stake: u64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(week as i64 == now / WEEK, TerraceError::BadParams);
        require!(legs.len() >= 2 && legs.len() <= 6 && stake > 0, TerraceError::BadParams);
        require!(ctx.remaining_accounts.len() == legs.len(), TerraceError::BadParams);
        for (leg, acc) in legs.iter().zip(ctx.remaining_accounts.iter()) {
            require_keys_eq!(leg.market, acc.key(), TerraceError::BadParams);
            let m: Account<Market> = Account::try_from(acc)?;
            require!(now < m.closes_at, TerraceError::Closed);
            require!(leg.side < m.outcomes, TerraceError::BadParams);
        }
        pay_in(&ctx.accounts.token_program, &ctx.accounts.user_usd, &ctx.accounts.pot_vault, &ctx.accounts.owner, stake)?;
        let g = &mut ctx.accounts.game;
        let pot = &mut ctx.accounts.pot;
        require!(!pot.closed, TerraceError::Closed);
        pot.week = week;
        pot.bump = ctx.bumps.pot;
        pot.total_stake += stake;
        pot.parlay_count += 1;
        let p = &mut ctx.accounts.parlay;
        p.id = g.parlay_count;
        g.parlay_count += 1;
        p.owner = ctx.accounts.owner.key();
        p.week = week;
        p.legs = legs;
        p.stake = stake;
        p.status = 0;
        p.claimed = false;
        p.bump = ctx.bumps.parlay;
        emit!(ParlayPlaced { parlay: p.key(), id: p.id, owner: p.owner, week, stake });
        Ok(())
    }

    /// Shield an acca before its first leg closes: it survives one wrong leg. One every SHIELD_EVERY weeks.
    /// Remaining accounts: the leg markets, in order.
    pub fn shield_parlay<'info>(ctx: Context<'_, '_, 'info, 'info, ShieldParlay<'info>>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let p = &ctx.accounts.parlay;
        require!(p.status == 0, TerraceError::Closed);
        require!(ctx.remaining_accounts.len() == p.legs.len(), TerraceError::BadParams);
        for (leg, acc) in p.legs.iter().zip(ctx.remaining_accounts.iter()) {
            require_keys_eq!(leg.market, acc.key(), TerraceError::BadParams);
            let m: Account<Market> = Account::try_from(acc)?;
            require!(now < m.closes_at, TerraceError::Closed);
        }
        let week = (now / WEEK) as u32;
        let pass = &mut ctx.accounts.pass;
        require!(!pass.used || week >= pass.last_week + SHIELD_EVERY, TerraceError::NotYet);
        pass.user = ctx.accounts.owner.key();
        pass.used = true;
        pass.last_week = week;
        pass.bump = ctx.bumps.pass;
        let sh = &mut ctx.accounts.shield;
        sh.parlay = p.key();
        sh.bump = ctx.bumps.shield;
        emit!(ParlayShielded { parlay: p.key(), owner: p.owner });
        Ok(())
    }

    /// Permissionless. Remaining accounts: (market, question) per leg, in order.
    /// A void leg drops out; any losing leg loses the slip, unless it's shielded: then one may lose.
    pub fn grade_parlay<'info>(ctx: Context<'_, '_, 'info, 'info, GradeParlay<'info>>) -> Result<()> {
        let p = &mut ctx.accounts.parlay;
        let pot = &mut ctx.accounts.pot;
        require!(p.status == 0, TerraceError::BadParams);
        require!(!pot.closed, TerraceError::Closed);
        require!(ctx.remaining_accounts.len() == p.legs.len() * 2, TerraceError::BadParams);
        let mut wrong = 0u8;
        for (i, leg) in p.legs.iter().enumerate() {
            let m: Account<Market> = Account::try_from(&ctx.remaining_accounts[i * 2])?;
            let q: Account<Question> = Account::try_from(&ctx.remaining_accounts[i * 2 + 1])?;
            require_keys_eq!(m.key(), leg.market, TerraceError::BadParams);
            require_keys_eq!(q.key(), m.question, TerraceError::WrongQuestion);
            require!(q.is_final(), TerraceError::NotYet);
            if let Some(w) = winning_side(m.kind, q.outcome) {
                if w != leg.side {
                    wrong += 1;
                }
            }
        }
        // The shield's address is fixed by the parlay, so a grader can't leave it out.
        let sh = &ctx.accounts.shield;
        let shielded = sh.owner == &crate::ID && sh.data_len() > 0;
        let won = wrong == 0 || (shielded && wrong == 1);
        p.status = if won { 1 } else { 2 };
        if won {
            pot.winning_stake += p.stake;
        }
        pot.graded += 1;
        emit!(ParlayGraded { parlay: p.key(), won });
        Ok(())
    }

    pub fn claim_parlay(ctx: Context<ClaimParlay>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let pot = &mut ctx.accounts.pot;
        let p = &mut ctx.accounts.parlay;
        let week_end = (pot.week as i64 + 1) * WEEK;
        require!(!p.claimed, TerraceError::AlreadyClaimed);
        let all_graded = pot.graded == pot.parlay_count;
        require!(
            (all_graded && now >= week_end + PARLAY_GRACE) || now >= week_end + PARLAY_FALLBACK,
            TerraceError::NotYet
        );
        pot.closed = true;
        let payout = if pot.winning_stake == 0 {
            p.stake // nobody won: everyone gets their stake back
        } else if p.status == 1 {
            (p.stake as u128 * pot.total_stake as u128 / pot.winning_stake as u128) as u64
        } else {
            0
        };
        p.claimed = true;
        if payout > 0 {
            let week = pot.week.to_le_bytes();
            let seeds: &[&[u8]] = &[b"pot", &week, &[pot.bump]];
            pay_out(&ctx.accounts.token_program, &ctx.accounts.pot_vault, &ctx.accounts.user_usd, &pot.to_account_info(), seeds, payout)?;
        }
        emit!(Claimed { market: p.key(), user: p.owner, payout });
        Ok(())
    }

    // ---------- leagues ----------

    pub fn create_league(
        ctx: Context<CreateLeague>,
        name: String,
        private: bool,
        code_hash: [u8; 32],
        entry_fee: u64,
        sealed: bool,
        season_end: i64,
    ) -> Result<()> {
        require!(name.len() <= 40, TerraceError::TooLong);
        require!(season_end > Clock::get()?.unix_timestamp, TerraceError::BadParams);
        let g = &mut ctx.accounts.game;
        let l = &mut ctx.accounts.league;
        l.id = g.league_count;
        g.league_count += 1;
        l.owner = ctx.accounts.owner.key();
        l.name = name;
        l.private = private;
        l.code_hash = if private { code_hash } else { [0; 32] };
        l.entry_fee = entry_fee;
        l.sealed = sealed;
        l.season_end = season_end;
        l.gameweek = 0;
        l.members = 0;
        l.pot = 0;
        l.proposals = 0;
        l.champion = Pubkey::default();
        l.bump = ctx.bumps.league;
        emit!(LeagueCreated { league: l.key(), id: l.id, owner: l.owner, private });
        Ok(())
    }

    pub fn join_league(ctx: Context<JoinLeague>, code: String) -> Result<()> {
        let l = &mut ctx.accounts.league;
        require!(l.champion == Pubkey::default(), TerraceError::Closed);
        if l.private {
            require!(hashv(&[code.as_bytes()]).to_bytes() == l.code_hash, TerraceError::BadCode);
        }
        if l.entry_fee > 0 {
            pay_in(&ctx.accounts.token_program, &ctx.accounts.user_usd, &ctx.accounts.league_vault, &ctx.accounts.user, l.entry_fee)?;
            l.pot += l.entry_fee;
        }
        l.members += 1;
        let mb = &mut ctx.accounts.member;
        mb.league = l.key();
        mb.user = ctx.accounts.user.key();
        mb.joined_at = Clock::get()?.unix_timestamp;
        mb.bump = ctx.bumps.member;
        emit!(LeagueJoined { league: l.key(), user: mb.user });
        Ok(())
    }

    /// The owner sets a gameweek, or anyone executes a passed members' proposal for one.
    /// `prize` comes out of the league pot now and goes to the gameweek's top scorer(s) once it's added up.
    /// A gameweek can be changed until the first member picks.
    pub fn set_gameweek(ctx: Context<SetGameweek>, gw: u16, locks_at: i64, fixtures: Vec<u64>, prize: u64) -> Result<()> {
        require!(!fixtures.is_empty() && fixtures.len() <= 10, TerraceError::BadParams);
        let l = &mut ctx.accounts.league;
        require!(l.champion == Pubkey::default(), TerraceError::Closed);
        if ctx.accounts.signer.key() != l.owner {
            let prop = ctx.accounts.proposal.as_mut().ok_or(TerraceError::Unauthorized)?;
            require_keys_eq!(prop.league, l.key(), TerraceError::Unauthorized);
            require!(prop.kind == 0 && prop.passed && !prop.executed, TerraceError::Unauthorized);
            let payload = (gw, locks_at, fixtures.clone(), prize).try_to_vec()?;
            require!(prop.payload == payload, TerraceError::BadParams);
            prop.executed = true;
        }
        let w = &mut ctx.accounts.gameweek;
        require!(w.entries == 0 && !w.paid, TerraceError::Closed);
        // Release any earlier reservation, then reserve the new prize.
        let free = l.pot.checked_add(w.prize).ok_or(TerraceError::Math)?;
        require!(prize <= free, TerraceError::BadParams);
        l.pot = free - prize;
        w.prize = prize;
        w.league = l.key();
        w.gw = gw;
        w.fixtures = fixtures;
        w.locks_at = locks_at;
        w.bump = ctx.bumps.gameweek;
        if gw > l.gameweek {
            l.gameweek = gw;
        }
        emit!(GameweekSet { league: l.key(), gw, locks_at });
        Ok(())
    }

    /// Open picks, locked match by match: a pick can change until its match kicks off, and with the
    /// Late Switch (once a season) one pick can change up to 15 minutes after. `banker` (a fixture in
    /// `preds`, or 0) scores double and can move until either match kicks off.
    /// Remaining accounts: the resolver Fixture of every gameweek fixture, in gameweek order.
    pub fn submit_picks<'info>(ctx: Context<'_, '_, 'info, 'info, SubmitPicks<'info>>, gw: u16, preds: Vec<Pred>, banker: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let w = &mut ctx.accounts.gameweek;
        require!(preds.len() <= w.fixtures.len(), TerraceError::BadParams);
        require!(ctx.remaining_accounts.len() == w.fixtures.len(), TerraceError::BadParams);
        let mut kickoffs = Vec::with_capacity(w.fixtures.len());
        for (f, acc) in w.fixtures.iter().zip(ctx.remaining_accounts.iter()) {
            let fx: Account<Fixture> = Account::try_from(acc)?;
            require!(fx.fixture_id == *f, TerraceError::WrongQuestion);
            kickoffs.push(fx.kickoff);
        }
        for (i, p) in preds.iter().enumerate() {
            require!(w.fixtures.contains(&p.fixture), TerraceError::BadParams);
            require!(!preds[..i].iter().any(|q| q.fixture == p.fixture), TerraceError::BadParams);
        }
        require!(banker == 0 || preds.iter().any(|p| p.fixture == banker), TerraceError::BadParams);
        let kickoff = |f: u64| w.fixtures.iter().position(|x| *x == f).map(|i| kickoffs[i]).unwrap_or(i64::MAX);

        let pk = &mut ctx.accounts.picks;
        require!(!pk.scored, TerraceError::BadParams);
        let fresh = pk.user == Pubkey::default();
        // Sealed picks were promised hidden until the first kickoff: they can be replaced only before it.
        require!(pk.commitment == [0; 32] || now < w.locks_at, TerraceError::Closed);
        let old: Vec<Pred> = if fresh || pk.commitment != [0; 32] { vec![] } else { pk.preds.clone() };
        let same = |a: Option<&Pred>, b: Option<&Pred>| match (a, b) {
            (None, None) => true,
            (Some(x), Some(y)) => x.home == y.home && x.away == y.away,
            _ => false,
        };
        let mut late = 0u8;
        for (i, f) in w.fixtures.iter().enumerate() {
            if now < kickoffs[i] {
                continue;
            }
            let was = old.iter().find(|p| p.fixture == *f);
            let now_pick = preds.iter().find(|p| p.fixture == *f);
            if !same(was, now_pick) {
                require!(now < kickoffs[i] + LATE_SWITCH, TerraceError::Closed);
                late += 1;
            }
        }
        let old_banker = if fresh { 0 } else { pk.banker };
        if banker != old_banker {
            require!(old_banker == 0 || now < kickoff(old_banker), TerraceError::Closed);
            require!(banker == 0 || now < kickoff(banker), TerraceError::Closed);
        }
        let ch = &mut ctx.accounts.chips;
        if ch.user == Pubkey::default() {
            ch.league = ctx.accounts.league.key();
            ch.user = ctx.accounts.user.key();
            ch.bump = ctx.bumps.chips;
        }
        if late > 0 {
            require!(late == 1 && ch.switch_gw == 0, TerraceError::Closed);
            ch.switch_gw = gw;
            pk.switched = true;
        }
        if fresh {
            w.entries += 1;
            pk.joker = false;
            pk.switched = late > 0;
        }
        pk.league = ctx.accounts.league.key();
        pk.user = ctx.accounts.user.key();
        pk.gw = gw;
        pk.preds = preds;
        pk.banker = banker;
        pk.commitment = [0; 32];
        pk.bump = ctx.bumps.picks;
        emit!(PicksSubmitted { league: pk.league, user: pk.user, gw, sealed: false, ciphertext: vec![] });
        Ok(())
    }

    /// Picks hidden until the gameweek locks: commitment = sha256(borsh(preds) ++ banker_le ++ salt).
    pub fn submit_sealed_picks(ctx: Context<SubmitPicks>, gw: u16, commitment: [u8; 32], ciphertext: Vec<u8>) -> Result<()> {
        let w = &mut ctx.accounts.gameweek;
        require!(Clock::get()?.unix_timestamp < w.locks_at, TerraceError::Closed);
        require!(ciphertext.len() <= 512, TerraceError::TooLong);
        let pk = &mut ctx.accounts.picks;
        require!(!pk.scored, TerraceError::BadParams);
        if pk.user == Pubkey::default() {
            w.entries += 1;
            pk.joker = false;
            pk.switched = false;
        }
        let ch = &mut ctx.accounts.chips;
        if ch.user == Pubkey::default() {
            ch.league = ctx.accounts.league.key();
            ch.user = ctx.accounts.user.key();
            ch.bump = ctx.bumps.chips;
        }
        pk.league = ctx.accounts.league.key();
        pk.user = ctx.accounts.user.key();
        pk.gw = gw;
        pk.preds = vec![];
        pk.banker = 0;
        pk.commitment = commitment;
        pk.bump = ctx.bumps.picks;
        emit!(PicksSubmitted { league: pk.league, user: pk.user, gw, sealed: true, ciphertext });
        Ok(())
    }

    pub fn reveal_picks(ctx: Context<RevealPicks>, preds: Vec<Pred>, banker: u64, salt: [u8; 32]) -> Result<()> {
        let pk = &mut ctx.accounts.picks;
        let signer = ctx.accounts.signer.key();
        require!(
            signer == ctx.accounts.game.reveal_authority || signer == pk.user,
            TerraceError::Unauthorized
        );
        require!(Clock::get()?.unix_timestamp >= ctx.accounts.gameweek.locks_at, TerraceError::NotYet);
        require!(pk.commitment != [0; 32], TerraceError::BadParams);
        let bytes = preds.try_to_vec()?;
        require!(hashv(&[&bytes[..], &banker.to_le_bytes()[..], &salt[..]]).to_bytes() == pk.commitment, TerraceError::BadReveal);
        for (i, p) in preds.iter().enumerate() {
            require!(ctx.accounts.gameweek.fixtures.contains(&p.fixture), TerraceError::BadParams);
            require!(!preds[..i].iter().any(|q| q.fixture == p.fixture), TerraceError::BadParams);
        }
        // A banker that isn't one of the picks just doesn't count.
        pk.banker = if preds.iter().any(|p| p.fixture == banker) { banker } else { 0 };
        pk.preds = preds;
        pk.commitment = [0; 32];
        emit!(PicksRevealed { league: pk.league, user: pk.user, gw: pk.gw });
        Ok(())
    }

    /// The Joker (once a season per league): every point this gameweek counts double.
    /// Played or taken back before the gameweek's first kickoff, on picks already in.
    pub fn set_joker(ctx: Context<SetJoker>, gw: u16, on: bool) -> Result<()> {
        require!(Clock::get()?.unix_timestamp < ctx.accounts.gameweek.locks_at, TerraceError::Closed);
        let pk = &mut ctx.accounts.picks;
        let ch = &mut ctx.accounts.chips;
        require!(!pk.scored, TerraceError::Closed);
        if on {
            require!(ch.joker_gw == 0, TerraceError::AlreadyClaimed);
            ch.joker_gw = gw;
            pk.joker = true;
        } else {
            require!(ch.joker_gw == gw && pk.joker, TerraceError::BadParams);
            ch.joker_gw = 0;
            pk.joker = false;
        }
        emit!(JokerSet { league: pk.league, user: pk.user, gw, on });
        Ok(())
    }

    /// Permissionless. Remaining accounts: the fixture Question for each pred, in order.
    /// Exact score 3 points, right result 1; the Banker's pick counts double, and the Joker doubles it all.
    /// A sealed entry never opened scores zero once SEALED_FALLBACK has passed (no remaining accounts).
    pub fn score_picks<'info>(ctx: Context<'_, '_, 'info, 'info, ScorePicks<'info>>) -> Result<()> {
        let pk = &mut ctx.accounts.picks;
        require!(!pk.scored, TerraceError::AlreadyClaimed);
        if pk.commitment != [0; 32] {
            let now = Clock::get()?.unix_timestamp;
            require!(now >= ctx.accounts.gameweek.locks_at + SEALED_FALLBACK, TerraceError::NotYet);
            pk.scored = true;
            pk.points = 0;
            ctx.accounts.gameweek.scored += 1;
            emit!(PicksScored { league: pk.league, user: pk.user, gw: pk.gw, points: 0 });
            return Ok(());
        }
        require!(ctx.remaining_accounts.len() == pk.preds.len(), TerraceError::BadParams);
        let mut points = 0u32;
        let mut exact = 0u16;
        let mut results = 0u16;
        for (p, acc) in pk.preds.iter().zip(ctx.remaining_accounts.iter()) {
            let q: Account<Question> = Account::try_from(acc)?;
            require!(q.kind == KIND_FIXTURE && q.fixture_id == p.fixture, TerraceError::WrongQuestion);
            require!(q.is_final(), TerraceError::NotYet);
            let mut pts = 0u32;
            if let Some((h, a)) = decode_score(q.outcome) {
                if h == p.home && a == p.away {
                    pts = 3;
                    exact += 1;
                } else if (h as i16 - a as i16).signum() == (p.home as i16 - p.away as i16).signum() {
                    pts = 1;
                    results += 1;
                }
            }
            if pk.banker != 0 && p.fixture == pk.banker {
                pts *= 2;
            }
            points += pts;
        }
        if pk.joker {
            points *= 2;
        }
        pk.scored = true;
        pk.points = points;
        let mb = &mut ctx.accounts.member;
        mb.points += points;
        mb.exact += exact;
        mb.results += results;
        ctx.accounts.gameweek.scored += 1;
        emit!(PicksScored { league: pk.league, user: pk.user, gw: pk.gw, points });
        Ok(())
    }

    /// Permissionless once every entry is scored. Pays the gameweek prize to the top scorer(s), split
    /// evenly on a tie (any remainder, or the whole prize if nobody picked, goes back to the pot).
    /// Remaining accounts: every Picks of the gameweek, then each winner's tUSD account in the order
    /// their Picks appear.
    pub fn pay_gameweek<'info>(ctx: Context<'_, '_, 'info, 'info, PayGameweek<'info>>) -> Result<()> {
        let w = &mut ctx.accounts.gameweek;
        let l = &mut ctx.accounts.league;
        require!(!w.paid, TerraceError::AlreadyClaimed);
        require!(w.scored == w.entries, TerraceError::NotYet);
        let n = w.entries as usize;
        require!(ctx.remaining_accounts.len() >= n, TerraceError::BadParams);
        let mut users: Vec<(Pubkey, u32)> = Vec::with_capacity(n);
        for acc in ctx.remaining_accounts[..n].iter() {
            let pk: Account<Picks> = Account::try_from(acc)?;
            require!(pk.league == l.key() && pk.gw == w.gw && pk.scored, TerraceError::BadParams);
            require!(!users.iter().any(|(u, _)| *u == pk.user), TerraceError::BadParams);
            users.push((pk.user, pk.points));
        }
        let top = users.iter().map(|(_, p)| *p).max().unwrap_or(0);
        let winners: Vec<Pubkey> = if top == 0 { vec![] } else { users.iter().filter(|(_, p)| *p == top).map(|(u, _)| *u).collect() };
        require!(ctx.remaining_accounts.len() == n + winners.len(), TerraceError::BadParams);
        w.paid = true;
        let prize = w.prize;
        if winners.is_empty() || prize == 0 {
            l.pot += prize;
            emit!(GameweekPaid { league: l.key(), gw: w.gw, prize: 0, winners: 0 });
            return Ok(());
        }
        let share = prize / winners.len() as u64;
        l.pot += prize - share * winners.len() as u64;
        let id = l.id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"league", &id, &[l.bump]];
        for (winner, acc) in winners.iter().zip(ctx.remaining_accounts[n..].iter()) {
            let to: Account<TokenAccount> = Account::try_from(acc)?;
            require_keys_eq!(to.owner, *winner, TerraceError::Unauthorized);
            require_keys_eq!(to.mint, ctx.accounts.league_vault.mint, TerraceError::BadParams);
            if share > 0 {
                token::transfer(
                    CpiContext::new_with_signer(
                        ctx.accounts.token_program.to_account_info(),
                        Transfer { from: ctx.accounts.league_vault.to_account_info(), to: acc.clone(), authority: l.to_account_info() },
                        &[seeds],
                    ),
                    share,
                )?;
            }
        }
        emit!(GameweekPaid { league: l.key(), gw: w.gw, prize, winners: winners.len() as u32 });
        Ok(())
    }

    /// Permissionless after the season ends. Remaining accounts: every Member of the league.
    pub fn crown<'info>(ctx: Context<'_, '_, 'info, 'info, Crown<'info>>) -> Result<()> {
        let l = &mut ctx.accounts.league;
        require!(Clock::get()?.unix_timestamp >= l.season_end, TerraceError::NotYet);
        require!(l.champion == Pubkey::default(), TerraceError::AlreadyClaimed);
        require!(ctx.remaining_accounts.len() == l.members as usize, TerraceError::BadParams);
        let mut seen: Vec<Pubkey> = Vec::with_capacity(l.members as usize);
        let mut best: Option<(u32, u16, i64, Pubkey)> = None;
        for acc in ctx.remaining_accounts.iter() {
            let mb: Account<Member> = Account::try_from(acc)?;
            require_keys_eq!(mb.league, l.key(), TerraceError::BadParams);
            require!(!seen.contains(&mb.user), TerraceError::BadParams);
            seen.push(mb.user);
            // Most points, then most exact scores, then whoever joined first.
            let better = match best {
                None => true,
                Some((p, e, j, _)) => {
                    mb.points > p || (mb.points == p && (mb.exact > e || (mb.exact == e && mb.joined_at < j)))
                }
            };
            if better {
                best = Some((mb.points, mb.exact, mb.joined_at, mb.user));
            }
        }
        let (_, _, _, champion) = best.ok_or(TerraceError::BadParams)?;
        require_keys_eq!(ctx.accounts.champion_usd.owner, champion, TerraceError::Unauthorized);
        l.champion = champion;
        if l.pot > 0 {
            let id = l.id.to_le_bytes();
            let seeds: &[&[u8]] = &[b"league", &id, &[l.bump]];
            pay_out(&ctx.accounts.token_program, &ctx.accounts.league_vault, &ctx.accounts.champion_usd, &l.to_account_info(), seeds, l.pot)?;
        }
        emit!(Crowned { league: l.key(), champion, pot: l.pot });
        Ok(())
    }

    // ---------- governance ----------

    /// kind 0: next gameweek (payload = borsh(gw u16, locks_at i64, fixtures Vec<u64>)),
    /// kind 1: featured take (payload = market pubkey), kind 2: anything else, shown as text.
    pub fn propose(ctx: Context<Propose>, kind: u8, payload: Vec<u8>, ends_at: i64) -> Result<()> {
        require!(payload.len() <= 160, TerraceError::TooLong);
        require!(ends_at > Clock::get()?.unix_timestamp, TerraceError::BadParams);
        let l = &mut ctx.accounts.league;
        let p = &mut ctx.accounts.proposal;
        p.league = l.key();
        p.n = l.proposals;
        l.proposals += 1;
        p.proposer = ctx.accounts.user.key();
        p.kind = kind;
        p.payload = payload;
        p.ends_at = ends_at;
        p.yes = 0;
        p.no = 0;
        p.passed = false;
        p.executed = false;
        p.bump = ctx.bumps.proposal;
        emit!(ProposalCreated { league: l.key(), proposal: p.key(), n: p.n, kind });
        Ok(())
    }

    pub fn vote_proposal(ctx: Context<VoteProposal>, yes: bool) -> Result<()> {
        let p = &mut ctx.accounts.proposal;
        require!(Clock::get()?.unix_timestamp < p.ends_at, TerraceError::Closed);
        if yes { p.yes += 1 } else { p.no += 1 }
        let v = &mut ctx.accounts.ballot;
        v.yes = yes;
        emit!(ProposalVoted { proposal: p.key(), user: ctx.accounts.user.key(), yes });
        Ok(())
    }

    pub fn close_proposal(ctx: Context<CloseProposal>) -> Result<()> {
        let p = &mut ctx.accounts.proposal;
        require!(Clock::get()?.unix_timestamp >= p.ends_at, TerraceError::NotYet);
        p.passed = p.yes > p.no;
        if p.kind != 0 {
            p.executed = p.passed;
        }
        emit!(ProposalClosed { proposal: p.key(), passed: p.passed });
        Ok(())
    }
}

/// Which side won, or None when the question was void (everyone is refunded).
pub fn winning_side(kind: u8, outcome: u64) -> Option<u8> {
    if outcome == VOID {
        return None;
    }
    match kind {
        TAKE => match outcome {
            YES => Some(0),
            NO => Some(1),
            _ => None,
        },
        _ => {
            let (h, a) = decode_score(outcome)?;
            Some(match kind {
                RESULT => if h > a { 0 } else if h == a { 1 } else { 2 },
                OVER25 => if h as u16 + a as u16 > 2 { 0 } else { 1 },
                BTTS => if h > 0 && a > 0 { 0 } else { 1 },
                _ => return None,
            })
        }
    }
}

fn pay_in<'info>(
    tp: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    to: &Account<'info, TokenAccount>,
    authority: &Signer<'info>,
    amount: u64,
) -> Result<()> {
    token::transfer(
        CpiContext::new(
            tp.to_account_info(),
            Transfer { from: from.to_account_info(), to: to.to_account_info(), authority: authority.to_account_info() },
        ),
        amount,
    )
}

fn pay_out<'info>(
    tp: &Program<'info, Token>,
    from: &Account<'info, TokenAccount>,
    to: &Account<'info, TokenAccount>,
    authority: &AccountInfo<'info>,
    seeds: &[&[u8]],
    amount: u64,
) -> Result<()> {
    token::transfer(
        CpiContext::new_with_signer(
            tp.to_account_info(),
            Transfer { from: from.to_account_info(), to: to.to_account_info(), authority: authority.clone() },
            &[seeds],
        ),
        amount,
    )
}

// ---------- state ----------

#[account]
#[derive(InitSpace)]
pub struct GameConfig {
    pub admin: Pubkey,
    pub minter: Pubkey,
    pub reveal_authority: Pubkey,
    pub usd_mint: Pubkey,
    pub market_count: u64,
    pub duel_count: u64,
    pub league_count: u64,
    pub parlay_count: u64,
    pub bump: u8,
    pub mint_auth_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct FaucetClaim {
    pub user: Pubkey,
    pub total: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub id: u64,
    pub creator: Pubkey,
    pub question: Pubkey,
    pub fixture_id: u64,
    pub kind: u8,
    pub outcomes: u8,
    pub closes_at: i64,
    pub sealed: bool,
    pub room: u64,
    pub pools: [u64; 3],
    pub sealed_pool: u64,
    pub bettors: u32,
    pub created_at: i64,
    pub bump: u8,
    #[max_len(200)]
    pub text: String,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub user: Pubkey,
    pub stakes: [u64; 3],
    pub sealed_stake: u64,
    pub commitment: [u8; 32],
    pub claimed: bool,
}

#[account]
#[derive(InitSpace)]
pub struct Duel {
    pub id: u64,
    pub challenger: Pubkey,
    pub opponent: Pubkey,
    pub market: Pubkey,
    pub side: u8,
    pub stake: u64,
    pub accepted: bool,
    pub settled: bool,
    pub created_at: i64,
    pub bump: u8,
    #[max_len(140)]
    pub message: String,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct Leg {
    pub market: Pubkey,
    pub side: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Parlay {
    pub id: u64,
    pub owner: Pubkey,
    pub week: u32,
    pub stake: u64,
    /// 0 pending, 1 won, 2 lost
    pub status: u8,
    pub claimed: bool,
    pub bump: u8,
    #[max_len(6)]
    pub legs: Vec<Leg>,
}

#[account]
#[derive(InitSpace)]
pub struct Pot {
    pub week: u32,
    pub total_stake: u64,
    pub winning_stake: u64,
    pub parlay_count: u32,
    pub graded: u32,
    pub closed: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct League {
    pub id: u64,
    pub owner: Pubkey,
    pub private: bool,
    pub code_hash: [u8; 32],
    pub entry_fee: u64,
    pub sealed: bool,
    pub season_end: i64,
    pub gameweek: u16,
    pub members: u32,
    pub pot: u64,
    pub proposals: u32,
    pub champion: Pubkey,
    pub bump: u8,
    #[max_len(40)]
    pub name: String,
}

#[account]
#[derive(InitSpace)]
pub struct Member {
    pub league: Pubkey,
    pub user: Pubkey,
    pub points: u32,
    pub exact: u16,
    pub results: u16,
    pub joined_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Gameweek {
    pub league: Pubkey,
    pub gw: u16,
    /// First kickoff: sealed picks and the Joker lock here. Open picks lock match by match.
    pub locks_at: i64,
    pub bump: u8,
    /// Prize for the gameweek's top scorer(s), reserved from the league pot when the gameweek is set.
    pub prize: u64,
    /// Members with picks in, and how many of those are scored.
    pub entries: u32,
    pub scored: u32,
    pub paid: bool,
    #[max_len(10)]
    pub fixtures: Vec<u64>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct Pred {
    pub fixture: u64,
    pub home: u8,
    pub away: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Picks {
    pub league: Pubkey,
    pub user: Pubkey,
    pub gw: u16,
    pub commitment: [u8; 32],
    pub scored: bool,
    pub points: u32,
    pub bump: u8,
    /// Banker: the fixture whose pick scores double (0 = none). Sealed picks commit to it.
    pub banker: u64,
    /// Joker played on this gameweek: every point doubles.
    pub joker: bool,
    /// Late Switch used on this gameweek.
    pub switched: bool,
    #[max_len(10)]
    pub preds: Vec<Pred>,
}

/// A member's once-a-season chips in a league: the gameweek each was played on (0 = unused).
#[account]
#[derive(InitSpace)]
pub struct Chips {
    pub league: Pubkey,
    pub user: Pubkey,
    pub joker_gw: u16,
    pub switch_gw: u16,
    pub bump: u8,
}

/// A fan's Shield allowance for accas: one every SHIELD_EVERY weeks.
#[account]
#[derive(InitSpace)]
pub struct ShieldPass {
    pub user: Pubkey,
    pub used: bool,
    pub last_week: u32,
    pub bump: u8,
}

/// Marks a shielded acca: it survives one wrong leg.
#[account]
#[derive(InitSpace)]
pub struct Shield {
    pub parlay: Pubkey,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Proposal {
    pub league: Pubkey,
    pub n: u32,
    pub proposer: Pubkey,
    pub kind: u8,
    pub ends_at: i64,
    pub yes: u32,
    pub no: u32,
    pub passed: bool,
    pub executed: bool,
    pub bump: u8,
    #[max_len(160)]
    pub payload: Vec<u8>,
}

#[account]
#[derive(InitSpace)]
pub struct Ballot {
    pub yes: bool,
}

// ---------- accounts ----------

#[derive(Accounts)]
pub struct InitGame<'info> {
    #[account(init, payer = admin, space = 8 + GameConfig::INIT_SPACE, seeds = [b"game"], bump)]
    pub game: Account<'info, GameConfig>,
    /// CHECK: PDA that is the mint authority of tUSD.
    #[account(seeds = [b"mint_auth"], bump)]
    pub mint_auth: UncheckedAccount<'info>,
    #[account(
        init,
        payer = admin,
        seeds = [b"usd_mint"],
        bump,
        mint::decimals = USD_DECIMALS,
        mint::authority = mint_auth,
    )]
    pub usd_mint: Account<'info, Mint>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetRoles<'info> {
    #[account(mut, seeds = [b"game"], bump = game.bump, has_one = admin)]
    pub game: Account<'info, GameConfig>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct Faucet<'info> {
    #[account(seeds = [b"game"], bump = game.bump, has_one = minter, has_one = usd_mint)]
    pub game: Account<'info, GameConfig>,
    /// CHECK: mint authority PDA.
    #[account(seeds = [b"mint_auth"], bump = game.mint_auth_bump)]
    pub mint_auth: UncheckedAccount<'info>,
    #[account(mut)]
    pub usd_mint: Account<'info, Mint>,
    #[account(
        init_if_needed,
        payer = minter,
        space = 8 + FaucetClaim::INIT_SPACE,
        seeds = [b"claim", user.key().as_ref()],
        bump
    )]
    pub claim: Account<'info, FaucetClaim>,
    /// CHECK: the fan being funded.
    pub user: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = minter,
        associated_token::mint = usd_mint,
        associated_token::authority = user,
    )]
    pub user_usd: Account<'info, TokenAccount>,
    #[account(mut)]
    pub minter: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut, seeds = [b"game"], bump = game.bump)]
    pub game: Account<'info, GameConfig>,
    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [b"market", game.market_count.to_le_bytes().as_ref()],
        bump
    )]
    pub market: Account<'info, Market>,
    #[account(
        init,
        payer = creator,
        associated_token::mint = usd_mint,
        associated_token::authority = market,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(address = game.usd_mint)]
    pub usd_mint: Account<'info, Mint>,
    pub question: Account<'info, Question>,
    pub fixture: Option<Account<'info, Fixture>>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Bet<'info> {
    #[account(mut, seeds = [b"market", market.id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"pos", market.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,
    #[account(mut, associated_token::mint = vault.mint, associated_token::authority = market)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = vault.mint, token::authority = user)]
    pub user_usd: Account<'info, TokenAccount>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Reveal<'info> {
    #[account(seeds = [b"game"], bump = game.bump)]
    pub game: Account<'info, GameConfig>,
    #[account(mut, seeds = [b"market", market.id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [b"pos", market.key().as_ref(), position.user.as_ref()], bump)]
    pub position: Account<'info, Position>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(seeds = [b"market", market.id.to_le_bytes().as_ref()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub question: Account<'info, Question>,
    #[account(mut, seeds = [b"pos", market.key().as_ref(), position.user.as_ref()], bump)]
    pub position: Account<'info, Position>,
    #[account(mut, associated_token::mint = vault.mint, associated_token::authority = market)]
    pub vault: Account<'info, TokenAccount>,
    /// Payout goes to the fan's own tUSD account; anyone may crank it.
    #[account(mut, associated_token::mint = vault.mint, associated_token::authority = position.user)]
    pub user_usd: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CreateDuel<'info> {
    #[account(mut, seeds = [b"game"], bump = game.bump)]
    pub game: Account<'info, GameConfig>,
    pub market: Account<'info, Market>,
    #[account(
        init,
        payer = challenger,
        space = 8 + Duel::INIT_SPACE,
        seeds = [b"duel", game.duel_count.to_le_bytes().as_ref()],
        bump
    )]
    pub duel: Account<'info, Duel>,
    #[account(
        init,
        payer = challenger,
        associated_token::mint = usd_mint,
        associated_token::authority = duel,
    )]
    pub escrow: Account<'info, TokenAccount>,
    #[account(address = game.usd_mint)]
    pub usd_mint: Account<'info, Mint>,
    #[account(mut, token::mint = usd_mint, token::authority = challenger)]
    pub user_usd: Account<'info, TokenAccount>,
    #[account(mut)]
    pub challenger: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptDuel<'info> {
    #[account(mut, seeds = [b"duel", duel.id.to_le_bytes().as_ref()], bump = duel.bump, has_one = market)]
    pub duel: Account<'info, Duel>,
    pub market: Account<'info, Market>,
    #[account(mut, associated_token::mint = escrow.mint, associated_token::authority = duel)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, token::mint = escrow.mint, token::authority = opponent)]
    pub user_usd: Account<'info, TokenAccount>,
    #[account(mut)]
    pub opponent: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CancelDuel<'info> {
    #[account(mut, seeds = [b"duel", duel.id.to_le_bytes().as_ref()], bump = duel.bump, has_one = challenger)]
    pub duel: Account<'info, Duel>,
    #[account(mut, associated_token::mint = escrow.mint, associated_token::authority = duel)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, token::mint = escrow.mint, token::authority = challenger)]
    pub user_usd: Account<'info, TokenAccount>,
    pub challenger: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ClaimDuel<'info> {
    #[account(mut, seeds = [b"duel", duel.id.to_le_bytes().as_ref()], bump = duel.bump, has_one = market)]
    pub duel: Account<'info, Duel>,
    pub market: Account<'info, Market>,
    pub question: Account<'info, Question>,
    #[account(mut, associated_token::mint = escrow.mint, associated_token::authority = duel)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, associated_token::mint = escrow.mint, associated_token::authority = duel.challenger)]
    pub challenger_usd: Account<'info, TokenAccount>,
    #[account(mut, associated_token::mint = escrow.mint, associated_token::authority = duel.opponent)]
    pub opponent_usd: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(week: u32)]
pub struct PlaceParlay<'info> {
    #[account(mut, seeds = [b"game"], bump = game.bump)]
    pub game: Account<'info, GameConfig>,
    #[account(
        init,
        payer = owner,
        space = 8 + Parlay::INIT_SPACE,
        seeds = [b"parlay", game.parlay_count.to_le_bytes().as_ref()],
        bump
    )]
    pub parlay: Account<'info, Parlay>,
    #[account(
        init_if_needed,
        payer = owner,
        space = 8 + Pot::INIT_SPACE,
        seeds = [b"pot", week.to_le_bytes().as_ref()],
        bump
    )]
    pub pot: Account<'info, Pot>,
    #[account(
        init_if_needed,
        payer = owner,
        associated_token::mint = usd_mint,
        associated_token::authority = pot,
    )]
    pub pot_vault: Account<'info, TokenAccount>,
    #[account(address = game.usd_mint)]
    pub usd_mint: Account<'info, Mint>,
    #[account(mut, token::mint = usd_mint, token::authority = owner)]
    pub user_usd: Account<'info, TokenAccount>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct GradeParlay<'info> {
    #[account(mut, seeds = [b"parlay", parlay.id.to_le_bytes().as_ref()], bump = parlay.bump)]
    pub parlay: Account<'info, Parlay>,
    #[account(mut, seeds = [b"pot", parlay.week.to_le_bytes().as_ref()], bump = pot.bump)]
    pub pot: Account<'info, Pot>,
    /// CHECK: the parlay's Shield PDA; shielded if it exists (owned by this program).
    #[account(seeds = [b"shield", parlay.key().as_ref()], bump)]
    pub shield: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ShieldParlay<'info> {
    #[account(seeds = [b"parlay", parlay.id.to_le_bytes().as_ref()], bump = parlay.bump, has_one = owner)]
    pub parlay: Account<'info, Parlay>,
    #[account(init, payer = owner, space = 8 + Shield::INIT_SPACE, seeds = [b"shield", parlay.key().as_ref()], bump)]
    pub shield: Account<'info, Shield>,
    #[account(init_if_needed, payer = owner, space = 8 + ShieldPass::INIT_SPACE, seeds = [b"shields", owner.key().as_ref()], bump)]
    pub pass: Account<'info, ShieldPass>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimParlay<'info> {
    #[account(mut, seeds = [b"parlay", parlay.id.to_le_bytes().as_ref()], bump = parlay.bump)]
    pub parlay: Account<'info, Parlay>,
    #[account(mut, seeds = [b"pot", parlay.week.to_le_bytes().as_ref()], bump = pot.bump)]
    pub pot: Account<'info, Pot>,
    #[account(mut, associated_token::mint = pot_vault.mint, associated_token::authority = pot)]
    pub pot_vault: Account<'info, TokenAccount>,
    #[account(mut, associated_token::mint = pot_vault.mint, associated_token::authority = parlay.owner)]
    pub user_usd: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct CreateLeague<'info> {
    #[account(mut, seeds = [b"game"], bump = game.bump)]
    pub game: Account<'info, GameConfig>,
    #[account(
        init,
        payer = owner,
        space = 8 + League::INIT_SPACE,
        seeds = [b"league", game.league_count.to_le_bytes().as_ref()],
        bump
    )]
    pub league: Account<'info, League>,
    #[account(
        init,
        payer = owner,
        associated_token::mint = usd_mint,
        associated_token::authority = league,
    )]
    pub league_vault: Account<'info, TokenAccount>,
    #[account(address = game.usd_mint)]
    pub usd_mint: Account<'info, Mint>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct JoinLeague<'info> {
    #[account(mut, seeds = [b"league", league.id.to_le_bytes().as_ref()], bump = league.bump)]
    pub league: Account<'info, League>,
    #[account(
        init,
        payer = user,
        space = 8 + Member::INIT_SPACE,
        seeds = [b"member", league.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub member: Account<'info, Member>,
    #[account(mut, associated_token::mint = league_vault.mint, associated_token::authority = league)]
    pub league_vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = league_vault.mint, token::authority = user)]
    pub user_usd: Account<'info, TokenAccount>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(gw: u16)]
pub struct SetGameweek<'info> {
    #[account(mut, seeds = [b"league", league.id.to_le_bytes().as_ref()], bump = league.bump)]
    pub league: Account<'info, League>,
    #[account(
        init_if_needed,
        payer = signer,
        space = 8 + Gameweek::INIT_SPACE,
        seeds = [b"gw", league.key().as_ref(), gw.to_le_bytes().as_ref()],
        bump
    )]
    pub gameweek: Account<'info, Gameweek>,
    #[account(mut)]
    pub proposal: Option<Account<'info, Proposal>>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(gw: u16)]
pub struct SubmitPicks<'info> {
    #[account(seeds = [b"league", league.id.to_le_bytes().as_ref()], bump = league.bump)]
    pub league: Account<'info, League>,
    #[account(seeds = [b"member", league.key().as_ref(), user.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(mut, seeds = [b"gw", league.key().as_ref(), gw.to_le_bytes().as_ref()], bump = gameweek.bump)]
    pub gameweek: Account<'info, Gameweek>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Picks::INIT_SPACE,
        seeds = [b"picks", league.key().as_ref(), gw.to_le_bytes().as_ref(), user.key().as_ref()],
        bump
    )]
    pub picks: Account<'info, Picks>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Chips::INIT_SPACE,
        seeds = [b"chips", league.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub chips: Account<'info, Chips>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(gw: u16)]
pub struct SetJoker<'info> {
    #[account(seeds = [b"gw", picks.league.as_ref(), gw.to_le_bytes().as_ref()], bump = gameweek.bump)]
    pub gameweek: Account<'info, Gameweek>,
    #[account(mut, seeds = [b"picks", picks.league.as_ref(), gw.to_le_bytes().as_ref(), user.key().as_ref()], bump = picks.bump)]
    pub picks: Account<'info, Picks>,
    #[account(mut, seeds = [b"chips", picks.league.as_ref(), user.key().as_ref()], bump = chips.bump)]
    pub chips: Account<'info, Chips>,
    pub user: Signer<'info>,
}

#[derive(Accounts)]
pub struct RevealPicks<'info> {
    #[account(seeds = [b"game"], bump = game.bump)]
    pub game: Account<'info, GameConfig>,
    #[account(seeds = [b"gw", picks.league.as_ref(), picks.gw.to_le_bytes().as_ref()], bump = gameweek.bump)]
    pub gameweek: Account<'info, Gameweek>,
    #[account(mut, seeds = [b"picks", picks.league.as_ref(), picks.gw.to_le_bytes().as_ref(), picks.user.as_ref()], bump = picks.bump)]
    pub picks: Account<'info, Picks>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct ScorePicks<'info> {
    #[account(mut, seeds = [b"picks", picks.league.as_ref(), picks.gw.to_le_bytes().as_ref(), picks.user.as_ref()], bump = picks.bump)]
    pub picks: Account<'info, Picks>,
    #[account(mut, seeds = [b"gw", picks.league.as_ref(), picks.gw.to_le_bytes().as_ref()], bump = gameweek.bump)]
    pub gameweek: Account<'info, Gameweek>,
    #[account(mut, seeds = [b"member", picks.league.as_ref(), picks.user.as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
}

#[derive(Accounts)]
pub struct PayGameweek<'info> {
    #[account(mut, seeds = [b"league", league.id.to_le_bytes().as_ref()], bump = league.bump)]
    pub league: Account<'info, League>,
    #[account(mut, seeds = [b"gw", league.key().as_ref(), gameweek.gw.to_le_bytes().as_ref()], bump = gameweek.bump)]
    pub gameweek: Account<'info, Gameweek>,
    #[account(mut, associated_token::mint = league_vault.mint, associated_token::authority = league)]
    pub league_vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Crown<'info> {
    #[account(mut, seeds = [b"league", league.id.to_le_bytes().as_ref()], bump = league.bump)]
    pub league: Account<'info, League>,
    #[account(mut, associated_token::mint = league_vault.mint, associated_token::authority = league)]
    pub league_vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = league_vault.mint)]
    pub champion_usd: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Propose<'info> {
    #[account(mut, seeds = [b"league", league.id.to_le_bytes().as_ref()], bump = league.bump)]
    pub league: Account<'info, League>,
    #[account(seeds = [b"member", league.key().as_ref(), user.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(
        init,
        payer = user,
        space = 8 + Proposal::INIT_SPACE,
        seeds = [b"prop", league.key().as_ref(), league.proposals.to_le_bytes().as_ref()],
        bump
    )]
    pub proposal: Account<'info, Proposal>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct VoteProposal<'info> {
    #[account(mut, seeds = [b"prop", proposal.league.as_ref(), proposal.n.to_le_bytes().as_ref()], bump = proposal.bump)]
    pub proposal: Account<'info, Proposal>,
    #[account(seeds = [b"member", proposal.league.as_ref(), user.key().as_ref()], bump = member.bump)]
    pub member: Account<'info, Member>,
    #[account(
        init,
        payer = user,
        space = 8 + Ballot::INIT_SPACE,
        seeds = [b"pvote", proposal.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub ballot: Account<'info, Ballot>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CloseProposal<'info> {
    #[account(mut, seeds = [b"prop", proposal.league.as_ref(), proposal.n.to_le_bytes().as_ref()], bump = proposal.bump)]
    pub proposal: Account<'info, Proposal>,
}

// ---------- events ----------

#[event]
pub struct Funded { pub user: Pubkey, pub amount: u64 }
#[event]
pub struct MarketCreated { pub market: Pubkey, pub id: u64, pub creator: Pubkey, pub question: Pubkey, pub fixture_id: u64, pub kind: u8, pub room: u64 }
#[event]
pub struct BetPlaced { pub market: Pubkey, pub user: Pubkey, pub side: u8, pub amount: u64, pub pools: [u64; 3] }
#[event]
pub struct SealedBet { pub market: Pubkey, pub user: Pubkey, pub amount: u64, pub commitment: [u8; 32], pub ciphertext: Vec<u8> }
#[event]
pub struct Revealed { pub market: Pubkey, pub user: Pubkey, pub side: u8, pub amount: u64 }
#[event]
pub struct Claimed { pub market: Pubkey, pub user: Pubkey, pub payout: u64 }
#[event]
pub struct DuelCreated { pub duel: Pubkey, pub id: u64, pub challenger: Pubkey, pub opponent: Pubkey, pub market: Pubkey, pub side: u8, pub stake: u64 }
#[event]
pub struct DuelAccepted { pub duel: Pubkey, pub opponent: Pubkey }
#[event]
pub struct DuelSettled { pub duel: Pubkey, pub winner: Pubkey, pub payout: u64 }
#[event]
pub struct ParlayPlaced { pub parlay: Pubkey, pub id: u64, pub owner: Pubkey, pub week: u32, pub stake: u64 }
#[event]
pub struct ParlayGraded { pub parlay: Pubkey, pub won: bool }
#[event]
pub struct LeagueCreated { pub league: Pubkey, pub id: u64, pub owner: Pubkey, pub private: bool }
#[event]
pub struct LeagueJoined { pub league: Pubkey, pub user: Pubkey }
#[event]
pub struct GameweekSet { pub league: Pubkey, pub gw: u16, pub locks_at: i64 }
#[event]
pub struct PicksSubmitted { pub league: Pubkey, pub user: Pubkey, pub gw: u16, pub sealed: bool, pub ciphertext: Vec<u8> }
#[event]
pub struct PicksRevealed { pub league: Pubkey, pub user: Pubkey, pub gw: u16 }
#[event]
pub struct PicksScored { pub league: Pubkey, pub user: Pubkey, pub gw: u16, pub points: u32 }
#[event]
pub struct JokerSet { pub league: Pubkey, pub user: Pubkey, pub gw: u16, pub on: bool }
#[event]
pub struct GameweekPaid { pub league: Pubkey, pub gw: u16, pub prize: u64, pub winners: u32 }
#[event]
pub struct ParlayShielded { pub parlay: Pubkey, pub owner: Pubkey }
#[event]
pub struct Crowned { pub league: Pubkey, pub champion: Pubkey, pub pot: u64 }
#[event]
pub struct ProposalCreated { pub league: Pubkey, pub proposal: Pubkey, pub n: u32, pub kind: u8 }
#[event]
pub struct ProposalVoted { pub proposal: Pubkey, pub user: Pubkey, pub yes: bool }
#[event]
pub struct ProposalClosed { pub proposal: Pubkey, pub passed: bool }

#[error_code]
pub enum TerraceError {
    #[msg("Bad parameters")]
    BadParams,
    #[msg("Too long")]
    TooLong,
    #[msg("Closed")]
    Closed,
    #[msg("Not yet")]
    NotYet,
    #[msg("Not allowed")]
    Unauthorized,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("A sealed pick is already in")]
    AlreadySealed,
    #[msg("Reveal does not match the sealed pick")]
    BadReveal,
    #[msg("Wrong question for this market")]
    WrongQuestion,
    #[msg("Wrong invite code")]
    BadCode,
    #[msg("Test dollar limit reached")]
    FaucetCap,
    #[msg("Math overflow")]
    Math,
}

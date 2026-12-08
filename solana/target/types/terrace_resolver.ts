/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/terrace_resolver.json`.
 */
export type TerraceResolver = {
  "address": "Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja",
  "metadata": {
    "name": "terraceResolver",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Terrace Resolver: open-source outcome resolution for Solana prediction markets"
  },
  "instructions": [
    {
      "name": "createQuestion",
      "discriminator": [
        222,
        74,
        49,
        30,
        160,
        220,
        179,
        27
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "question",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  101,
                  115,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "arg",
                "path": "id"
              }
            ]
          }
        },
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "id",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "fixtureId",
          "type": "u64"
        },
        {
          "name": "notBefore",
          "type": "i64"
        },
        {
          "name": "rule",
          "type": "string"
        }
      ]
    },
    {
      "name": "dispute",
      "discriminator": [
        216,
        92,
        128,
        146,
        202,
        85,
        135,
        73
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "question",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  101,
                  115,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "question.id",
                "account": "question"
              }
            ]
          }
        },
        {
          "name": "disputer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "finalize",
      "discriminator": [
        171,
        61,
        218,
        56,
        127,
        115,
        12,
        217
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "question",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  101,
                  115,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "question.id",
                "account": "question"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "initConfig",
      "discriminator": [
        23,
        235,
        115,
        232,
        168,
        96,
        1,
        231
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "reporters",
          "type": {
            "vec": "pubkey"
          }
        },
        {
          "name": "quorum",
          "type": "u8"
        },
        {
          "name": "disputeWindow",
          "type": "i64"
        },
        {
          "name": "disputeBond",
          "type": "u64"
        }
      ]
    },
    {
      "name": "onReport",
      "docs": [
        "Chainlink CRE receiver. The Keystone Forwarder verifies the DON's signatures, then calls",
        "this with its per-receiver PDA as signer. That PDA is registered as one reporter, so a",
        "CRE workflow's vote counts exactly like any other reporter's.",
        "`report` = borsh(CreVote { outcome: u64 }); accounts after the two forwarder accounts:",
        "config, question, disputer, treasury."
      ],
      "discriminator": [
        214,
        173,
        18,
        221,
        173,
        148,
        151,
        208
      ],
      "accounts": [
        {
          "name": "state"
        },
        {
          "name": "forwarderAuthority",
          "docs": [
            "PDA [\"forwarder\", state, this program] of the forwarder program, signed by its CPI."
          ],
          "signer": true
        },
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "question",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  101,
                  115,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "question.id",
                "account": "question"
              }
            ]
          }
        },
        {
          "name": "disputer",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "metadata",
          "type": "bytes"
        },
        {
          "name": "report",
          "type": "bytes"
        }
      ]
    },
    {
      "name": "setParams",
      "discriminator": [
        27,
        234,
        178,
        52,
        147,
        2,
        187,
        141
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        }
      ],
      "args": [
        {
          "name": "disputeWindow",
          "type": "i64"
        },
        {
          "name": "disputeBond",
          "type": "u64"
        },
        {
          "name": "treasury",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "setReporters",
      "discriminator": [
        15,
        14,
        71,
        106,
        45,
        42,
        244,
        238
      ],
      "accounts": [
        {
          "name": "config",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "signer": true,
          "relations": [
            "config"
          ]
        }
      ],
      "args": [
        {
          "name": "reporters",
          "type": {
            "vec": "pubkey"
          }
        },
        {
          "name": "quorum",
          "type": "u8"
        }
      ]
    },
    {
      "name": "submitAttestation",
      "docs": [
        "Any API as a reporter. The transaction carries an Ed25519 signature-verify instruction",
        "(right before this one) over `attestation_message(question, round, outcome)`; the",
        "signing key must be a registered reporter. Anyone can relay it and pay the fee."
      ],
      "discriminator": [
        238,
        220,
        255,
        105,
        183,
        211,
        40,
        83
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "question",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  101,
                  115,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "question.id",
                "account": "question"
              }
            ]
          }
        },
        {
          "name": "disputer",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        },
        {
          "name": "instructions",
          "address": "Sysvar1nstructions1111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "outcome",
          "type": "u64"
        }
      ]
    },
    {
      "name": "upsertFixture",
      "discriminator": [
        63,
        97,
        207,
        204,
        6,
        236,
        103,
        163
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "fixture",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  105,
                  120,
                  116,
                  117,
                  114,
                  101
                ]
              },
              {
                "kind": "arg",
                "path": "fixtureId"
              }
            ]
          }
        },
        {
          "name": "reporter",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "fixtureId",
          "type": "u64"
        },
        {
          "name": "league",
          "type": "u32"
        },
        {
          "name": "season",
          "type": "u16"
        },
        {
          "name": "home",
          "type": "u32"
        },
        {
          "name": "away",
          "type": "u32"
        },
        {
          "name": "kickoff",
          "type": "i64"
        }
      ]
    },
    {
      "name": "voidStale",
      "docs": [
        "Liveness: if reporters never agree (an API dies, a match is abandoned and nobody",
        "reports), anyone can settle the question as VOID a week after it was due, and every",
        "market on it refunds. A pending dispute bond goes back to the disputer."
      ],
      "discriminator": [
        203,
        244,
        15,
        146,
        222,
        43,
        30,
        226
      ],
      "accounts": [
        {
          "name": "question",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  101,
                  115,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "question.id",
                "account": "question"
              }
            ]
          }
        },
        {
          "name": "disputer",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "vote",
      "discriminator": [
        227,
        110,
        155,
        23,
        136,
        126,
        172,
        25
      ],
      "accounts": [
        {
          "name": "config",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  99,
                  111,
                  110,
                  102,
                  105,
                  103
                ]
              }
            ]
          }
        },
        {
          "name": "question",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  113,
                  117,
                  101,
                  115,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "question.id",
                "account": "question"
              }
            ]
          }
        },
        {
          "name": "reporter",
          "signer": true
        },
        {
          "name": "disputer",
          "writable": true
        },
        {
          "name": "treasury",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "outcome",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "fixture",
      "discriminator": [
        46,
        254,
        24,
        43,
        40,
        44,
        141,
        197
      ]
    },
    {
      "name": "question",
      "discriminator": [
        111,
        22,
        150,
        220,
        181,
        122,
        118,
        127
      ]
    },
    {
      "name": "resolverConfig",
      "discriminator": [
        204,
        63,
        161,
        214,
        155,
        61,
        188,
        176
      ]
    }
  ],
  "events": [
    {
      "name": "disputed",
      "discriminator": [
        186,
        235,
        91,
        209,
        148,
        93,
        152,
        217
      ]
    },
    {
      "name": "finalized",
      "discriminator": [
        4,
        77,
        242,
        80,
        20,
        152,
        247,
        252
      ]
    },
    {
      "name": "fixtureUpserted",
      "discriminator": [
        2,
        225,
        25,
        245,
        132,
        161,
        91,
        42
      ]
    },
    {
      "name": "proposed",
      "discriminator": [
        216,
        37,
        138,
        141,
        130,
        208,
        180,
        153
      ]
    },
    {
      "name": "questionCreated",
      "discriminator": [
        34,
        127,
        167,
        217,
        216,
        141,
        151,
        205
      ]
    },
    {
      "name": "reportersSet",
      "discriminator": [
        100,
        203,
        213,
        167,
        206,
        221,
        229,
        11
      ]
    },
    {
      "name": "voted",
      "discriminator": [
        189,
        74,
        101,
        127,
        109,
        214,
        95,
        130
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "notReporter",
      "msg": "Not a reporter"
    },
    {
      "code": 6001,
      "name": "badParams",
      "msg": "Bad parameters"
    },
    {
      "code": 6002,
      "name": "ruleTooLong",
      "msg": "Rule too long"
    },
    {
      "code": 6003,
      "name": "notVoting",
      "msg": "Question is not taking votes"
    },
    {
      "code": 6004,
      "name": "tooEarly",
      "msg": "Too early to resolve"
    },
    {
      "code": 6005,
      "name": "badOutcome",
      "msg": "Outcome not valid for this question kind"
    },
    {
      "code": 6006,
      "name": "notProposed",
      "msg": "Question has no proposed outcome"
    },
    {
      "code": 6007,
      "name": "windowClosed",
      "msg": "Dispute window has closed"
    },
    {
      "code": 6008,
      "name": "windowOpen",
      "msg": "Dispute window is still open"
    },
    {
      "code": 6009,
      "name": "badAttestation",
      "msg": "Missing or invalid signed attestation"
    }
  ],
  "types": [
    {
      "name": "disputed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "question",
            "type": "pubkey"
          },
          {
            "name": "disputer",
            "type": "pubkey"
          },
          {
            "name": "proposed",
            "type": "u64"
          },
          {
            "name": "bond",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "finalized",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "question",
            "type": "pubkey"
          },
          {
            "name": "outcome",
            "type": "u64"
          },
          {
            "name": "disputed",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "fixture",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "fixtureId",
            "type": "u64"
          },
          {
            "name": "league",
            "type": "u32"
          },
          {
            "name": "season",
            "type": "u16"
          },
          {
            "name": "home",
            "type": "u32"
          },
          {
            "name": "away",
            "type": "u32"
          },
          {
            "name": "kickoff",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "fixtureUpserted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "fixtureId",
            "type": "u64"
          },
          {
            "name": "kickoff",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "proposed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "question",
            "type": "pubkey"
          },
          {
            "name": "outcome",
            "type": "u64"
          },
          {
            "name": "closesAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "question",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "id",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "creator",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "fixtureId",
            "type": "u64"
          },
          {
            "name": "notBefore",
            "type": "i64"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "state",
            "type": "u8"
          },
          {
            "name": "round",
            "type": "u8"
          },
          {
            "name": "outcome",
            "type": "u64"
          },
          {
            "name": "proposedAt",
            "type": "i64"
          },
          {
            "name": "finalizedAt",
            "type": "i64"
          },
          {
            "name": "disputer",
            "type": "pubkey"
          },
          {
            "name": "bond",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "votes",
            "type": {
              "vec": {
                "defined": {
                  "name": "voteRecord"
                }
              }
            }
          },
          {
            "name": "rule",
            "type": "string"
          }
        ]
      }
    },
    {
      "name": "questionCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "question",
            "type": "pubkey"
          },
          {
            "name": "id",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "fixtureId",
            "type": "u64"
          },
          {
            "name": "notBefore",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "reportersSet",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "reporters",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "quorum",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "resolverConfig",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "reporters",
            "type": {
              "vec": "pubkey"
            }
          },
          {
            "name": "quorum",
            "type": "u8"
          },
          {
            "name": "disputeWindow",
            "type": "i64"
          },
          {
            "name": "disputeBond",
            "type": "u64"
          },
          {
            "name": "treasury",
            "type": "pubkey"
          },
          {
            "name": "questionCount",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "voteRecord",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "reporter",
            "type": "pubkey"
          },
          {
            "name": "outcome",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "voted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "question",
            "type": "pubkey"
          },
          {
            "name": "reporter",
            "type": "pubkey"
          },
          {
            "name": "outcome",
            "type": "u64"
          },
          {
            "name": "round",
            "type": "u8"
          }
        ]
      }
    }
  ]
};

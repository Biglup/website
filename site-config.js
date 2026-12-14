/* Company facts for the Biglup Labs website, in both languages.
   The pages do not load this file; scripts/render-pages.py reads it and writes
   en/index.html and zh-TW/index.html. Edit facts here, then run:
     python3 scripts/render-pages.py && python3 scripts/check-site.py */
window.SITE_CONFIG = {
  "company": "Biglup Labs",
  "legalName": "比格魯普有限公司",
  "publicUrl": "https://biglup.io/",
  "email": "team@biglup.io",
  "github": "https://github.com/Biglup",
  "registrationNumber": "90027698",
  "registeredOn": {"en": "October 27, 2022", "zh-TW": "2022 年 10 月 27 日"},
  "location": {"en": "Taipei, Taiwan", "zh-TW": "台灣台北"},
  "address": {
    "en": "2F., No. 1, Sec. 5, Zhongxiao E. Rd., Xinyi Dist., Taipei City 110, Taiwan",
    "zh-TW": "110 台北市信義區忠孝東路五段 1 號 2 樓"
  },
  "founder": {
    "name": "Angel Castillo",
    "role": {"en": "Founder and principal engineer", "zh-TW": "創辦人暨首席工程師"},
    "github": "https://github.com/AngelCastilloB"
  },
  "cardanoCRelease": {"en": "Version 2.0 is a release candidate", "zh-TW": "2.0 版為候選發行版"},
  "clients": [
    {
      "name": "Input Output (IOG)",
      "period": {"en": "2022 to present", "zh-TW": "2022 年至今"},
      "description": {
        "en": "Engineering on the Lace wallet and the Cardano JavaScript SDK, across Cardano, Bitcoin and Midnight.",
        "zh-TW": "參與 Lace 錢包與 Cardano JavaScript SDK 的工程開發，涵蓋 Cardano、Bitcoin 與 Midnight。"
      }
    },
    {
      "name": "Exodus",
      "period": {"en": "2025 to 2026", "zh-TW": "2025 年至 2026 年"},
      "description": {
        "en": "Blockchain engineering for the Exodus multi-chain wallet.",
        "zh-TW": "為 Exodus 多鏈錢包提供區塊鏈工程服務。"
      }
    }
  ],
  "technologies": [
    {"label": {"en": "Blockchains", "zh-TW": "區塊鏈"},
     "items": {"en": ["Cardano", "Bitcoin", "Midnight", "Solana", "Ethereum and EVM chains"],
               "zh-TW": ["Cardano", "Bitcoin", "Midnight", "Solana", "Ethereum 與 EVM 鏈"]}},
    {"label": {"en": "Smart contracts", "zh-TW": "智慧合約"},
     "items": {"en": ["Plutus", "Aiken", "Solana programs (Rust, Anchor)", "EVM contracts"],
               "zh-TW": ["Plutus", "Aiken", "Solana 程式（Rust、Anchor）", "EVM 合約"]}},
    {"label": {"en": "Languages", "zh-TW": "程式語言"},
     "items": {"en": ["C", "C++", "Rust", "TypeScript", "Haskell", "Python", "Lean"],
               "zh-TW": ["C", "C++", "Rust", "TypeScript", "Haskell", "Python", "Lean"]}},
    {"label": {"en": "Cryptography", "zh-TW": "密碼學"},
     "items": {"en": ["Ed25519", "ECDSA (secp256k1)", "hierarchical deterministic keys (BIP32, BIP39)", "multi-signature", "passkeys (WebAuthn)", "CBOR"],
               "zh-TW": ["Ed25519", "ECDSA（secp256k1）", "階層式確定性金鑰（BIP32、BIP39）", "多重簽章", "通行金鑰（WebAuthn）", "CBOR"]}},
    {"label": {"en": "Devices", "zh-TW": "裝置"},
     "items": {"en": ["air-gapped QR signing on low-cost offline hardware"],
               "zh-TW": ["在低成本離線硬體上以 QR 碼進行隔離式簽署"]}}
  ],
  "grants": [
    {
      "fund": "Fund 11",
      "proposal": "1100037",
      "title": "Bind-friendly C Library for Cardano",
      "amount": "200,000 ADA",
      "milestones": {"en": "Five, June 2024 to March 2025", "zh-TW": "五項，2024 年 6 月至 2025 年 3 月"},
      "scope": {
        "en": "Cryptography, address codecs, serialization, the transaction builder and documentation.",
        "zh-TW": "密碼學、地址編解碼、序列化、交易建構器與技術文件。"
      },
      "output": "cardano-c",
      "outputAnchor": "cardano-c",
      "links": {
        "proposal": "https://projectcatalyst.io/funds/11/cardano-open-developers/bind-friendly-c-library-for-cardano",
        "milestones": "https://milestones.projectcatalyst.io/projects/1100037",
        "repository": "https://github.com/Biglup/cardano-c"
      }
    },
    {
      "fund": "Fund 14",
      "proposal": "1400031",
      "title": "Cardano SeedSigner: DIY air-gapped hardware wallet",
      "amount": "100,000 ADA",
      "milestones": {"en": "Six, January to October 2026", "zh-TW": "六項，2026 年 1 月至 10 月"},
      "scope": null,
      "output": "Cardano SeedSigner",
      "outputAnchor": "seedsigner",
      "links": {
        "proposal": "https://projectcatalyst.io/funds/14/cardano-use-cases-concepts/cardano-seedsigner-diy-air-gapped-hardware-wallet",
        "milestones": "https://milestones.projectcatalyst.io/projects/1400031",
        "repository": "https://github.com/Biglup/cardano-seedsigner"
      }
    }
  ],
  "developerPortal": "https://developers.cardano.org/tools/cometa-js/",
  "internship": {
    "format": {"en": "Part-time, remote-friendly within Taiwan", "zh-TW": "兼職，可在台灣境內遠端參與"},
    "language": {"en": "English; Mandarin welcome", "zh-TW": "以英文為主，也歡迎使用中文"}
  }
};

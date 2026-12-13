    print("Create secure key handler")
    password = get_password()
    secure_key_handler = SoftwareBip32SecureKeyHandler.from_entropy(
        entropy, password, get_password
    )

    print("Get account public key")
    extended_public_key = secure_key_handler.get_account_public_key(
        AccountDerivationPath(
            purpose=harden(KeyDerivationPurpose.STANDARD),
            coin_type=harden(CoinType.CARDANO),
            account=harden(0)
        )
    )

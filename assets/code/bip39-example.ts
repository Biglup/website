  monitor.logInfo('Converting mnemonic words to entropy...');
  const entropy = Cometa.mnemonicToEntropy(MNEMONICS.split(' '));

  monitor.logInfo('Create secure key handler');
  const password = await getPassword();
  const secureKeyHander = Cometa.SoftwareBip32SecureKeyHandler.fromEntropy(entropy, password, getPassword);

  monitor.logInfo('Get account public key');
  const extendedPublicKey = await secureKeyHander.getAccountPublicKey({
    account: Cometa.harden(0),
    coinType: Cometa.harden(Cometa.CoinType.Cardano),
    purpose: Cometa.harden(Cometa.KeyDerivationPurpose.Standard)
  });

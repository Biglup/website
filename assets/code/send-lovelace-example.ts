const builder = await wallet.createTransactionBuilder();

const unsignedTx = await builder
  .sendLovelace({ address: RECEIVING_ADDRESS, amount: 12000000n })
  .expiresIn(HOUR_IN_SECONDS * 2)
  .build();

monitor.endTask('Transaction built successfully.', TaskResult.Success);

monitor.logInfo('Signing transaction...');
const witnessSet = await wallet.signTransaction(unsignedTx, true);
const signedTx = Cometa.applyVkeyWitnessSet(unsignedTx, witnessSet);

builder = wallet.create_transaction_builder()

transaction = builder \
    .send_lovelace(address=RECEIVING_ADDRESS, amount=LOVELACE_TO_SEND) \
    .expires_in(HOUR_IN_SECONDS * 2) \
    .build()

print("Transaction built successfully.")

print("Signing transaction...")
witness_set = wallet.sign_transaction(transaction)

transaction.apply_vkey_witnesses(witness_set)

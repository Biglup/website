let paymentValue := Value.lovelace payment.value
let change := utxo.output.value.val.difference (paymentValue + Value.lovelace fee.value)
let _ ← EIO.ofExcept change.checkOutput
let paymentOutput ← Output.create recipient paymentValue
let mut outputs := #[paymentOutput]
unless change.isZero do
  outputs := outputs.push (← Output.create utxo.output.address change)

let inputs ← InputSet.ofList [utxo.reference]
let body ← TransactionBody.create {
  inputs, outputs, fee
  invalidAfter := some expiry.toUInt64
  network := some .testnet }
Transaction.ofBody body

  cardano_secure_key_handler_t* key_handler = NULL;

  result = cardano_software_secure_key_handler_new(
    entropy_bytes,
    entropy_size,
    (const byte_t*)&PASSWORD[0],
    strlen(PASSWORD),
    &get_passphrase,
    &key_handler);

  if (result != CARDANO_SUCCESS)
  {
    console_error("Failed to create secure key handler: %s\n", cardano_error_to_string(result));

    return EXIT_FAILURE;
  }

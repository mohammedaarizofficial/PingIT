defmodule PingitServer.Accounts.Password do
  @moduledoc """
  Password policy and Argon2id hashing (module-1-authentication.md sections 6 and 11).

  Policy: at least 12 characters, counted as Unicode grapheme clusters, and at most
  1024 bytes of UTF-8, to bound hashing cost. No composition rules and no 72-byte
  limit. Passwords containing NUL bytes are rejected at registration. Hashing uses the
  Argon2id parameters configured in `config/config.exs`.

  Verification always performs Argon2 work, including for unknown users, oversized
  input and invalid input. Login timing therefore does not reveal which check failed.
  """

  @min_graphemes 12
  @max_bytes 1024

  @doc "Minimum length in grapheme clusters."
  def min_graphemes, do: @min_graphemes

  @doc "Maximum length in UTF-8 bytes."
  def max_bytes, do: @max_bytes

  @doc """
  Checks the registration password policy. The byte limit is checked first so that
  oversized input is rejected without counting graphemes. A NUL byte is rejected
  because it cannot be stored safely as text.
  """
  @spec check_length(term()) :: :ok | {:error, :too_short | :too_long | :invalid_characters}
  def check_length(password) when is_binary(password) do
    cond do
      byte_size(password) > @max_bytes -> {:error, :too_long}
      String.contains?(password, <<0>>) -> {:error, :invalid_characters}
      String.length(password) < @min_graphemes -> {:error, :too_short}
      true -> :ok
    end
  end

  def check_length(_), do: {:error, :invalid_characters}

  @doc "Hashes a password with Argon2id. Returns the encoded hash."
  @spec hash(String.t()) :: String.t()
  def hash(password) when is_binary(password), do: Argon2.hash_pwd_salt(password)

  @doc """
  Verifies a password against a stored hash. Pass `nil` when no account exists. The
  same Argon2 work is performed and `false` is returned. Oversized input, NUL bytes
  and non-binary input also return `false` after that work.
  """
  @spec verify(term(), String.t() | nil) :: boolean()
  def verify(password, hash) when is_binary(password) and is_binary(hash) do
    if usable_for_verify?(password) do
      Argon2.verify_pass(password, hash)
    else
      _ = Argon2.no_user_verify()
      false
    end
  end

  def verify(_password, _hash) do
    _ = Argon2.no_user_verify()
    false
  end

  defp usable_for_verify?(password) do
    byte_size(password) <= @max_bytes and not String.contains?(password, <<0>>)
  end
end

defmodule PingitServer.Accounts.Token do
  @moduledoc """
  Session token primitives (module-1-authentication.md section 7).

  A token is 32 cryptographically random bytes. The client receives it encoded as
  URL-safe Base64 without padding (43 characters). The database stores only
  `SHA-256(raw)`. This module never logs, inspects or persists raw tokens.
  """

  @raw_bytes 32
  @encoded_length 43

  @doc "Returns 32 cryptographically random bytes."
  @spec generate() :: binary()
  def generate, do: :crypto.strong_rand_bytes(@raw_bytes)

  @doc "Encodes 32 raw bytes as URL-safe Base64 without padding."
  @spec encode(binary()) :: String.t()
  def encode(raw) when is_binary(raw) and byte_size(raw) == @raw_bytes do
    Base.url_encode64(raw, padding: false)
  end

  @doc """
  Strictly decodes a client-supplied token.

  Accepts only the canonical 43-character URL-safe encoding of exactly 32 bytes.
  Anything else (wrong length, standard Base64 characters, padding, non-canonical
  trailing bits, non-binary input) returns `:error`.
  """
  @spec decode(term()) :: {:ok, binary()} | :error
  def decode(encoded) when is_binary(encoded) and byte_size(encoded) == @encoded_length do
    with {:ok, raw} when byte_size(raw) == @raw_bytes <-
           Base.url_decode64(encoded, padding: false),
         true <- Base.url_encode64(raw, padding: false) == encoded do
      {:ok, raw}
    else
      _ -> :error
    end
  end

  def decode(_), do: :error

  @doc "Returns the SHA-256 hash of a raw token. This is the only value stored."
  @spec hash(binary()) :: binary()
  def hash(raw) when is_binary(raw) and byte_size(raw) == @raw_bytes do
    :crypto.hash(:sha256, raw)
  end
end

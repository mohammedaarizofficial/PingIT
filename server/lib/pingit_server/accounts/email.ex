defmodule PingitServer.Accounts.Email do
  @moduledoc """
  Email normalisation and validation (module-1-authentication.md section 5.1).

  Normalisation trims surrounding whitespace and lowercases the address. It runs
  before storage and before lookup, so the same address always maps to one account.
  The database `citext` unique index remains the final guarantee.

  Validation is deliberately conservative: one `@`, no whitespace or control
  characters (including NUL), a dot in the domain, and at most 254 bytes.
  """

  @max_bytes 254
  @format ~r/\A[^@\s\x00-\x1F\x7F]+@[^@\s\x00-\x1F\x7F]+\.[^@\s\x00-\x1F\x7F]+\z/

  @doc "Maximum length in bytes (RFC 5321 path limit)."
  def max_bytes, do: @max_bytes

  @doc "Trims and lowercases an email. Non-binary input is returned unchanged."
  @spec normalize(term()) :: term()
  def normalize(email) when is_binary(email), do: email |> String.trim() |> String.downcase()
  def normalize(other), do: other

  @doc "True when a normalised email is well-formed and within the length limit."
  @spec valid?(term()) :: boolean()
  def valid?(email) when is_binary(email) and byte_size(email) <= @max_bytes do
    Regex.match?(@format, email)
  end

  def valid?(_), do: false
end

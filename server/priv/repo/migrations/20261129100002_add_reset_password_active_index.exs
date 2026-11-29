defmodule PingitServer.Repo.Migrations.AddResetPasswordActiveIndex do
  use Ecto.Migration

  # M1-F S2: at most one unrevoked reset_password token per user. Defence in depth: the
  # application revokes earlier tokens under the user row lock (Accounts.create_password_reset_token/2).
  # Existing-data check before creating this index (must return no rows):
  #   SELECT user_id, count(*) FROM user_tokens
  #   WHERE context = 'reset_password' AND revoked_at IS NULL
  #   GROUP BY user_id HAVING count(*) > 1;
  # Reversible: rollback drops only this index.
  def change do
    create unique_index(:user_tokens, [:user_id],
             name: :user_tokens_one_active_reset_index,
             where: "context = 'reset_password' AND revoked_at IS NULL"
           )
  end
end

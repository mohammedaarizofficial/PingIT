defmodule PingitServer.Repo.Migrations.CreateDeviceOwnerships do
  use Ecto.Migration

  # Device ownership MVP (approved Option A), migration 1 of 5. ADDITIVE ONLY: this creates an
  # empty table. Nothing reads or writes it until the application code is deployed in the
  # stop-the-world window. The legacy devices.user_id and the legacy composite keys stay in place.
  #
  # Invariants enforced here:
  #   * one active owner per device: partial unique index on device_id WHERE released_at IS NULL;
  #   * composite targets for user_tokens and users: (user_id, id) and (id, user_id, device_id);
  #   * release consistency and reason values are checked by the database.
  #
  # Reversal is not supported: dropping this table would destroy ownership history.
  def change do
    create table(:device_ownerships, primary_key: false) do
      add :id, :uuid, primary_key: true
      add :device_id, references(:devices, type: :uuid, on_delete: :restrict), null: false
      add :user_id, references(:users, type: :uuid, on_delete: :delete_all), null: false
      add :claimed_at, :utc_datetime_usec, null: false
      add :released_at, :utc_datetime_usec
      add :release_reason, :text

      timestamps(type: :utc_datetime_usec)
    end

    create unique_index(:device_ownerships, [:user_id, :id],
             name: :device_ownerships_user_id_id_index
           )

    create unique_index(:device_ownerships, [:id, :user_id, :device_id],
             name: :device_ownerships_id_user_device_index
           )

    create unique_index(:device_ownerships, [:device_id],
             where: "released_at IS NULL",
             name: :device_ownerships_one_active_owner
           )

    create index(:device_ownerships, [:user_id, :released_at])

    create constraint(:device_ownerships, :device_ownerships_release_consistency_check,
             check: "(released_at IS NULL) = (release_reason IS NULL)"
           )

    create constraint(:device_ownerships, :device_ownerships_release_reason_check,
             check: "release_reason IS NULL OR release_reason IN ('logout', 'revoked')"
           )

    create constraint(:device_ownerships, :device_ownerships_time_order_check,
             check: "released_at IS NULL OR released_at >= claimed_at"
           )
  end
end

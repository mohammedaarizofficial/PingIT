defmodule PingitServer.Repo.Migrations.BackfillDeviceOwnerships do
  use Ecto.Migration

  # Device ownership MVP, migration 2 of 5. Creates one ownership row per existing device, from
  # the legacy devices.user_id. Revoked devices get a released row with reason 'revoked'.
  #
  # Stops, and changes nothing, if the table already has rows or if any device was revoked
  # before it was created. Such records need a decision, not a silent repair.
  #
  # Reversal is not supported: dropping the rows would destroy ownership history.
  def up do
    %{rows: [[existing]]} = repo().query!("SELECT count(*) FROM device_ownerships")

    if existing > 0 do
      raise "device_ownerships is not empty (#{existing} rows); refusing to backfill"
    end

    %{rows: [[bad_order]]} =
      repo().query!(
        "SELECT count(*) FROM devices WHERE revoked_at IS NOT NULL AND revoked_at < inserted_at"
      )

    if bad_order > 0 do
      raise "#{bad_order} revoked devices have revoked_at before inserted_at; refusing to backfill"
    end

    execute("""
    INSERT INTO device_ownerships
      (id, device_id, user_id, claimed_at, released_at, release_reason, inserted_at, updated_at)
    SELECT
      gen_random_uuid(),
      d.id,
      d.user_id,
      d.inserted_at,
      d.revoked_at,
      CASE WHEN d.revoked_at IS NULL THEN NULL ELSE 'revoked' END,
      timezone('UTC', now()),
      timezone('UTC', now())
    FROM devices d
    """)
  end

  def down do
    raise """
    Automatic rollback of the device ownership backfill is deliberately unsupported. Removing
    the rows would destroy ownership history. Any reversal needs a reviewed, explicitly
    authorized recovery plan.
    """
  end
end

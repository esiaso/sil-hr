import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Suite single sign-on.
 * - external_session: which identity-provider session (issuer + sid) each PeopleTrack
 *   login came from, so a back-channel logout from the identity provider can end it,
 *   and sign-out here can end the session there.
 * - idp_sync_state: what was last pushed to the identity provider for each employee
 *   (its user id there and a hash of the record), so the sync only sends what changed.
 */
export class SuiteSso1764200000000 implements MigrationInterface {
  name = 'SuiteSso1764200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE external_session (
        family_id uuid PRIMARY KEY,
        user_id uuid NOT NULL REFERENCES user_account(id) ON DELETE CASCADE,
        issuer varchar(300) NOT NULL,
        subject varchar(200) NOT NULL,
        idp_sid varchar(200),
        id_token text,
        created_at timestamptz(3) NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX external_session_sid ON external_session (issuer, idp_sid)`);
    await q.query(`CREATE INDEX external_session_subject ON external_session (issuer, subject)`);

    await q.query(`
      CREATE TABLE idp_sync_state (
        employee_id uuid PRIMARY KEY REFERENCES employee(id) ON DELETE CASCADE,
        idp_user_id varchar(200),
        synced_hash char(64),
        enabled boolean NOT NULL DEFAULT true,
        synced_at timestamptz(3),
        error text,
        error_at timestamptz(3)
      )`);
    await q.query(`CREATE UNIQUE INDEX idp_sync_state_user ON idp_sync_state (idp_user_id) WHERE idp_user_id IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE idp_sync_state`);
    await q.query(`DROP TABLE external_session`);
  }
}

import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Claims against approved pre-authorisations: each cover category says whether its claims
 * must settle an approved pre-authorisation. On for every category (the hospital's rule);
 * HR can turn it off per category, for example for outpatient visits.
 */
export class PreAuthClaims1764300000000 implements MigrationInterface {
  name = 'PreAuthClaims1764300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE medical_category ADD COLUMN pre_auth_required boolean NOT NULL DEFAULT true`);
    await q.query(`CREATE INDEX ix_medical_ledger_application ON medical_ledger (application_id) WHERE application_id IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX ix_medical_ledger_application`);
    await q.query(`ALTER TABLE medical_category DROP COLUMN pre_auth_required`);
  }
}

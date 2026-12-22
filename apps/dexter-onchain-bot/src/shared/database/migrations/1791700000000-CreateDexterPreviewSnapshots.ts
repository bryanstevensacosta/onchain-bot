import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateDexterPreviewSnapshots1791700000000
  implements MigrationInterface
{
  name = 'CreateDexterPreviewSnapshots1791700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "dexter_preview_snapshots" ("id" character varying(32) NOT NULL, "address" character varying(128) NOT NULL, "chain" character varying(32) NOT NULL, "symbol" character varying(64) NOT NULL, "timeframe" character varying(16), "token" jsonb NOT NULL, "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_dexter_preview_snapshots_id" PRIMARY KEY ("id"))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "dexter_preview_snapshots"`);
  }
}

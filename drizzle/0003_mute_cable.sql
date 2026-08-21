ALTER TABLE "star" ALTER COLUMN "is_template" DROP NOT NULL;--> statement-breakpoint
UPDATE "star" SET "is_template" = NULL WHERE "is_template" = false;--> statement-breakpoint
ALTER TABLE "star" ADD COLUMN "is_mirror" boolean;--> statement-breakpoint
ALTER TABLE "star" ADD COLUMN "is_sponsorable" boolean;

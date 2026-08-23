ALTER TABLE "star_tag" DROP CONSTRAINT "star_tag_star_id_star_id_fk";
--> statement-breakpoint
ALTER TABLE "star_tag" DROP CONSTRAINT "star_tag_tag_id_user_tag_id_fk";
--> statement-breakpoint
ALTER TABLE "star_tag" ADD COLUMN "user_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "star_tag" ADD CONSTRAINT "star_tag_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "star_id_userId_idx" ON "star" USING btree ("id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_tag_id_userId_idx" ON "user_tag" USING btree ("id","user_id");--> statement-breakpoint
ALTER TABLE "star_tag" ADD CONSTRAINT "star_tag_star_owner_fk" FOREIGN KEY ("star_id","user_id") REFERENCES "public"."star"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "star_tag" ADD CONSTRAINT "star_tag_tag_owner_fk" FOREIGN KEY ("tag_id","user_id") REFERENCES "public"."user_tag"("id","user_id") ON DELETE cascade ON UPDATE no action;

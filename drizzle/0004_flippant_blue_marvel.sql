CREATE TABLE "star_tag" (
	"star_id" text NOT NULL,
	"tag_id" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "star_tag_star_id_tag_id_pk" PRIMARY KEY("star_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "user_tag" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "star_tag" ADD CONSTRAINT "star_tag_star_id_star_id_fk" FOREIGN KEY ("star_id") REFERENCES "public"."star"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "star_tag" ADD CONSTRAINT "star_tag_tag_id_user_tag_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."user_tag"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_tag" ADD CONSTRAINT "user_tag_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "star_tag_tagId_idx" ON "star_tag" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX "user_tag_userId_idx" ON "user_tag" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_tag_userId_normalizedName_idx" ON "user_tag" USING btree ("user_id","normalized_name");
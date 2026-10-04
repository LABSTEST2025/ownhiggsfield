CREATE TABLE "generations" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_model_id" text NOT NULL,
	"model_label" text NOT NULL,
	"kind" text NOT NULL,
	"prompt" text NOT NULL,
	"params" jsonb NOT NULL,
	"references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"key_id" text NOT NULL,
	"provider_task_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"billed" boolean DEFAULT false NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"cost_source" text,
	"estimated_cost" bigint NOT NULL,
	"priced_at" timestamp with time zone NOT NULL,
	"real_cost" bigint,
	"raw_cost_usd" double precision,
	"is_byok" boolean,
	"outputs" jsonb,
	"error_code" text,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "generations_user_created_at_idx" ON "generations" USING btree ("user_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "generations_status_updated_at_idx" ON "generations" USING btree ("status","updated_at");

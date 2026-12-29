ALTER TABLE `agent_change_tag` ADD `kept` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `agent_confirmation_pending_tag_idx` ON `agent_confirmation` (`tag_id`) WHERE "agent_confirmation"."assigned_stars" is not null;--> statement-breakpoint
-- Pre-release requests cannot prove their assignments have never changed.
UPDATE agent_confirmation SET assigned_stars = NULL WHERE assigned_stars IS NOT NULL;
--> statement-breakpoint
-- Index only live snapshots. Each link edit invalidates any affected requests
-- in its own transaction, including web edits, undo and cascading deletes.
CREATE TRIGGER invalidate_confirmation_on_assignment AFTER INSERT ON star_tag
BEGIN
  UPDATE agent_confirmation SET assigned_stars = NULL
  WHERE tag_id = NEW.tag_id AND assigned_stars IS NOT NULL;
END;
--> statement-breakpoint
CREATE TRIGGER invalidate_confirmation_on_removal AFTER DELETE ON star_tag
BEGIN
  UPDATE agent_confirmation SET assigned_stars = NULL
  WHERE tag_id = OLD.tag_id AND assigned_stars IS NOT NULL;
END;

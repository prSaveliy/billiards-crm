-- AlterTable
ALTER TABLE "match_participant" ADD COLUMN     "frame_points_bonus" SMALLINT,
ADD COLUMN     "frame_points_target" SMALLINT,
ADD COLUMN     "race_to_frames" SMALLINT,
ADD COLUMN     "race_to_points" SMALLINT;

-- Check Constraints (Sparse Explicit Handicap Overrides)
ALTER TABLE "match_participant"
  ADD CONSTRAINT "chk_participant_race_override"
    CHECK (num_nonnulls("race_to_frames", "race_to_points") <= 1),
  ADD CONSTRAINT "chk_participant_frame_points_mode"
    CHECK (num_nonnulls("frame_points_target", "frame_points_bonus") <= 1),
  ADD CONSTRAINT "chk_participant_handicap_positive" CHECK (
    ("race_to_frames" IS NULL OR "race_to_frames" > 0) AND
    ("race_to_points" IS NULL OR "race_to_points" > 0) AND
    ("frame_points_target" IS NULL OR "frame_points_target" > 0) AND
    ("frame_points_bonus" IS NULL OR "frame_points_bonus" > 0)
  );

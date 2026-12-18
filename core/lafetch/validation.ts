import { z } from "zod";
import { ACTION_TYPES, CONDITION_FIELDS, CONDITION_OPS, TRIGGER_TYPES } from "./types";
import { isValidTimeZone } from "./time";

const email = z.string().trim().toLowerCase().email().max(254);

export const ruleSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullish(),
  enabled: z.boolean().default(true),
  trigger_type: z.enum(TRIGGER_TYPES),
  conditions: z
    .array(
      z.object({
        field: z.enum(CONDITION_FIELDS),
        op: z.enum(CONDITION_OPS),
        value: z.union([z.string().max(500), z.number(), z.boolean(), z.array(z.string().max(100)).max(50)]),
      }),
    )
    .max(20)
    .default([]),
  actions: z.array(z.object({ type: z.enum(ACTION_TYPES) })).min(1).max(4),
  recipients: z.array(email).max(25).default([]),
  schedule: z
    .object({
      time: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).optional(),
      weekday: z.number().int().min(0).max(6).optional(),
    })
    .default({}),
  options: z
    .object({
      repeat_every_days: z.number().int().min(1).max(365).nullable().optional(),
      delivery: z.enum(["per_creator", "digest"]).optional(),
    })
    .default({}),
  template_subject: z.string().trim().min(1).max(250),
  template_body: z.string().min(1).max(10_000),
});
export type RuleInput = z.infer<typeof ruleSchema>;

export const settingsSchema = z
  .object({
    check_frequency_hours: z.number().int().min(1).max(720),
    batch_size: z.number().int().min(1).max(500),
    concurrency: z.number().int().min(1).max(10),
    removal_confirmations: z.number().int().min(1).max(5),
    max_retries: z.number().int().min(0).max(10),
    timezone: z.string().refine(isValidTimeZone, "Unknown time zone"),
    default_recipients: z.array(email).max(25),
    monitoring_enabled: z.boolean(),
    sheet_url: z.string().trim().max(500).url().refine((v) => v.startsWith("https://docs.google.com/spreadsheets/"), "Must be a Google Sheets link").nullable(),
    sheet_sync_enabled: z.boolean(),
  })
  .partial();

export const importSchema = z.object({
  rows: z
    .array(
      z.object({
        input: z.string().trim().min(1).max(300),
        displayName: z.string().trim().max(120).optional(),
        notes: z.string().trim().max(1000).optional(),
      }),
    )
    .min(1)
    .max(5000),
  preview: z.boolean().optional(),
});

export const memberSchema = z.object({ email, role: z.enum(["owner", "editor", "viewer"]) });

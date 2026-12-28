/**
 * Models for the public API at https://api.burningman.org, as published in its OpenAPI
 * document. Optional fields are `nullish` because the API returns both null and missing keys.
 */
import { z } from "zod";

const occurrenceSchema = z.object({
  start_time: z.string().nullable(),
  end_time: z.string().nullable(),
});

const eventTypeSchema = z.object({
  id: z.string().nullish(),
  label: z.string().nullable(),
  abbr: z.string().nullish(),
});

export const playaEventSchema = z.object({
  uid: z.string(),
  event_id: z.number().nullish(),
  title: z.string(),
  slug: z.string().nullish(),
  description: z.string().nullish(),
  event_type: eventTypeSchema.nullish(),
  year: z.number(),
  occurrence_set: z
    .array(occurrenceSchema)
    .nullish()
    .transform((items) => items ?? []),
  hosted_by_camp: z.string().nullish(),
  located_at_art: z.string().nullish(),
  other_location: z.string().nullish(),
  print_description: z.string().nullish(),
  all_day: z.boolean().nullish(),
  check_location: z.boolean().nullish(),
  url: z.string().nullish(),
  contact: z.string().nullish(),
});

const artLocationSchema = z.object({
  hour: z.number().nullish(),
  minute: z.number().nullish(),
  distance: z.number().nullish(),
  category: z.string().nullish(),
  gps_latitude: z.number().nullish(),
  gps_longitude: z.number().nullish(),
});

const artImageSchema = z.object({
  thumbnail_url: z.string().nullish(),
  gallery_ref: z.string().nullish(),
});

export const playaArtSchema = z.object({
  uid: z.string(),
  name: z.string(),
  year: z.number(),
  artist: z.string().nullish(),
  hometown: z.string().nullish(),
  description: z.string().nullish(),
  category: z.string().nullish(),
  program: z.string().nullish(),
  donation_link: z.string().nullish(),
  location: artLocationSchema.nullish(),
  location_string: z.string().nullish(),
  images: z.array(artImageSchema).nullish(),
  url: z.string().nullish(),
  contact_email: z.string().nullish(),
  guided_tours: z.boolean().nullish(),
  self_guided_tour_map: z.boolean().nullish(),
  needs_volunteers: z.boolean().nullish(),
});

const campLocationSchema = z.object({
  frontage: z.string().nullish(),
  intersection: z.string().nullish(),
  intersection_type: z.string().nullish(),
  dimensions: z.string().nullish(),
  exact_location: z.string().nullish(),
});

/** CampModel from the API's OpenAPI document (`/openapi.json`). */
export const playaCampSchema = z.object({
  uid: z.string(),
  name: z.string(),
  year: z.number(),
  url: z.string().nullish(),
  contact_email: z.string().nullish(),
  hometown: z.string().nullish(),
  description: z.string().nullish(),
  landmark: z.string().nullish(),
  accepting_campers: z.boolean().nullish(),
  location: campLocationSchema.nullish(),
  location_string: z.string().nullish(),
  images: z.array(artImageSchema).nullish(),
});

export const playaMutantVehicleSchema = z.object({
  uid: z.string(),
  name: z.string(),
  year: z.number(),
  url: z.string().nullish(),
  donation_link: z.string().nullish(),
  contact_email: z.string().nullish(),
  hometown: z.string().nullish(),
  description: z.string().nullish(),
  artist: z.string().nullish(),
  images: z.array(artImageSchema).nullish(),
  tags: z.array(z.string()).default([]),
});

export type PlayaEvent = z.infer<typeof playaEventSchema>;
export type PlayaArt = z.infer<typeof playaArtSchema>;
export type PlayaCamp = z.infer<typeof playaCampSchema>;
export type PlayaMutantVehicle = z.infer<typeof playaMutantVehicleSchema>;

export interface PlayaResources {
  event: PlayaEvent;
  art: PlayaArt;
  camp: PlayaCamp;
  mv: PlayaMutantVehicle;
}
export type PlayaResource = keyof PlayaResources;

export const resourceSchemas = {
  event: playaEventSchema,
  art: playaArtSchema,
  camp: playaCampSchema,
  mv: playaMutantVehicleSchema,
} as const;

/** The first year the API serves for each resource. */
export const MIN_YEARS: Readonly<Record<PlayaResource, number>> = { event: 2009, art: 2015, camp: 2015, mv: 2026 };

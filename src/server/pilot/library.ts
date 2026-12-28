import { z } from "zod";

import { saveTags, fail } from "./storage.ts";
import type { Owner, PilotEnv } from "./storage.ts";

const starsSchema = z.array(
  z.object({
    id: z.int().positive(),
    name: z.string(),
    language: z.string().nullable(),
    private: z.boolean(),
    starredAt: z.string(),
    sponsorable: z.boolean().nullable(),
  })
);

function visible(user: Owner) {
  const rows = starsSchema.parse(JSON.parse(user.publicStars));

  const evidenceUntil =
    user.privateToken && user.evidenceUntil > Date.now()
      ? user.evidenceUntil
      : 0;

  if (evidenceUntil) {
    rows.push(...starsSchema.parse(JSON.parse(user.privateStars)));
  }

  return { rows, evidenceUntil };
}

function assignments(user: Owner): Record<number, string[]> {
  return z.record(z.string(), z.array(z.string())).parse(JSON.parse(user.tags));
}

export async function tag(req: Request, env: PilotEnv, user: Owner) {
  const input = z
    .object({
      id: z.int().positive(),
      tags: z.array(z.string().trim().min(1).max(50)).max(20),
    })
    .safeParse(await req.json());

  if (!input.success) {
    fail(400, "Invalid tags.");
  }

  const { id, tags } = input.data;

  const star = visible(user).rows.find((row) => row.id === id);

  if (!star) {
    fail(404, "Unknown repository.");
  }

  const updated = assignments(user);
  updated[id] = [...new Set(tags)];
  await saveTags(env, user, JSON.stringify(updated), star.private);

  return new Response(null, { status: 204 });
}

export function library(user: Owner, params: URLSearchParams) {
  const links = assignments(user);

  const { rows, evidenceUntil } = visible(user);

  const all = rows.map((row) => ({
    ...row,
    tags: links[row.id] ?? [],
  }));

  const q = params.get("q")?.toLowerCase() ?? "";
  const languages = new Set(params.getAll("language"));
  const tagName = params.get("tag");

  const stars = all.filter(
    (row) =>
      row.name.toLowerCase().includes(q) &&
      (!languages.size || (row.language && languages.has(row.language))) &&
      (!tagName || row.tags.includes(tagName))
  );

  return Response.json({
    localId: user.localId,
    evidenceUntil,
    githubId: user.githubId,
    privateEnabled: !!user.privateToken,
    count: stars.length,
    stars,
    languages: [
      ...new Set(all.flatMap((s) => (s.language ? [s.language] : []))),
    ],
    tags: [...new Set(all.flatMap((s) => s.tags))],
  });
}

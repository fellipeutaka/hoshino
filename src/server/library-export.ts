import { and, asc, eq } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { star, starTag, userTag } from "#/db/schema.ts";
import { auth } from "#/server/auth.ts";

const cacheControl = "private, no-store";

export async function downloadLibrary({ request }: { request: Request }) {
  const session = await auth.api.getSession({ headers: request.headers });

  if (!session?.session || !session.user) {
    return new Response(null, {
      status: 401,
      headers: { "Cache-Control": cacheControl },
    });
  }

  const userId = session.user.id;

  // Keep all three lists consistent if a sync or tag edit runs during export.
  const [repositories, tags, assignments] = await db.batch([
    db
      .select({
        githubRepoId: star.githubRepoId,
        name: star.name,
        fullName: star.fullName,
        ownerLogin: star.ownerLogin,
        htmlUrl: star.htmlUrl,
        description: star.description,
        language: star.language,
        isPrivate: star.isPrivate,
        visibility: star.visibility,
        isFork: star.isFork,
        isTemplate: star.isTemplate,
        isArchived: star.isArchived,
        isMirror: star.isMirror,
        isSponsorable: star.isSponsorable,
        stargazersCount: star.stargazersCount,
        githubCreatedAt: star.githubCreatedAt,
        starredAt: star.starredAt,
        syncedAt: star.syncedAt,
        isStarred: star.isStarred,
      })
      .from(star)
      .where(eq(star.userId, userId))
      .orderBy(asc(star.githubRepoId)),
    db
      .select({ id: userTag.id, name: userTag.name })
      .from(userTag)
      .where(eq(userTag.userId, userId))
      .orderBy(asc(userTag.id)),
    db
      .select({ githubRepoId: star.githubRepoId, tagId: starTag.tagId })
      .from(starTag)
      .innerJoin(
        star,
        and(eq(star.id, starTag.starId), eq(star.userId, starTag.userId))
      )
      .where(eq(starTag.userId, userId))
      .orderBy(asc(star.githubRepoId), asc(starTag.tagId)),
  ]);

  return Response.json(
    { version: 1, repositories, tags, assignments },
    {
      headers: {
        "Cache-Control": cacheControl,
        "Content-Disposition": 'attachment; filename="hoshino-library.json"',
      },
    }
  );
}

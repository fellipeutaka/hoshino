export const firstGithub = {
  id: 123,
  login: "alice",
  accessToken: "synthetic-github-access",
  refreshToken: "synthetic-github-refresh",
};

export const secondGithub = {
  id: 456,
  login: "alice-work",
  accessToken: "second-synthetic-access",
  refreshToken: "second-synthetic-refresh",
};

export type GithubIdentity = typeof firstGithub;

const identities = [firstGithub, secondGithub];

/** The code the simulated GitHub returns when this identity signs in. */
export function githubCode({ login }: GithubIdentity) {
  return `synthetic-code-${login}`;
}

/** Find who a request to the simulated GitHub acts for. */
export function githubIdentity(authorization: string | null, body: string) {
  const code = new URLSearchParams(body).get("code");
  const token = authorization?.split(" ")[1];

  const identity = identities.find(
    (candidate) =>
      candidate.accessToken === token || githubCode(candidate) === code
  );

  return identity ?? firstGithub;
}

export function githubOAuthPayload(
  url: string,
  github = firstGithub,
  email = "alice@example.com"
) {
  switch (url) {
    case "https://github.com/login/oauth/access_token": {
      return {
        access_token: github.accessToken,
        refresh_token: github.refreshToken,
        scope: "repo",
        token_type: "bearer",
      };
    }

    case "https://api.github.com/user": {
      return { id: github.id, login: github.login, email };
    }

    case "https://api.github.com/user/emails": {
      return [{ email, verified: true, primary: true }];
    }

    default: {
      throw new Error("Unexpected external request");
    }
  }
}

export function cookies(response: { headers: Pick<Headers, "getSetCookie"> }) {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");
}

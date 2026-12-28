export const firstGithub = {
  id: 123,
  login: "alice",
  accessToken: "synthetic-github-access",
  refreshToken: "synthetic-github-refresh",
};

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

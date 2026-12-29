import { caseFold } from "unicode-case-folding";

import { repositoryAttributeKeys } from "#/features/stars/schemas.ts";

import type { StarListFilters } from "./star-list-filters.ts";

// Reviewed against GET https://api.github.com/repos/{fullName}.
// All nine had visibility: "public", private: false and mirror_url: null. Only
// the exceptions to fork, archived and is_template being false are marked
// below. Sponsorship uses
// GitHub GraphQL Repository.hasSponsorshipsEnabled. A null value marks a
// REST-only record demonstrating a partial snapshot. Tags are examples.
export const demoReviewedOn = "December 28, 2026";

const tryNext = { id: "try", name: "Try next" };
const reference = { id: "reference", name: "Reference" };
export const exampleTags = [reference, tryNext];

const publicSource = {
  isPublic: true,
  isPrivate: false,
  isInternal: false,
  isFork: false,
  isTemplate: false,
  isArchived: false,
  isMirror: false,
};

const demoRepositories = [
  {
    fullName: "denoland/deno",
    description: "A modern runtime for JavaScript and TypeScript.",
    language: "Rust",
    isSponsorable: true,
    tags: [tryNext],
  },
  {
    fullName: "denoland/std",
    description: "The Deno Standard Library",
    language: "TypeScript",
    isSponsorable: false,
    tags: [tryNext, reference],
  },
  {
    fullName: "denoland/deno_lint",
    description:
      "Blazing fast linter for JavaScript and TypeScript written in Rust",
    language: "Rust",
    isSponsorable: false,
    tags: [reference],
  },
  {
    fullName: "denoland/dotland",
    description: "[Archived] deno.land website",
    language: "TypeScript",
    isArchived: true,
    isSponsorable: false,
    tags: [],
  },
  {
    fullName: "actions/typescript-action",
    description:
      "Create a TypeScript Action with tests, linting, workflow, publishing, and versioning",
    language: "TypeScript",
    isTemplate: true,
    isSponsorable: false,
    tags: [tryNext],
  },
  {
    fullName: "rust-lang/rust",
    description:
      "Empowering everyone to build reliable and efficient software.",
    language: "Rust",
    isSponsorable: true,
    tags: [reference],
  },
  {
    fullName: "rust-lang/llvm-project",
    description: "Rust-specific fork of LLVM.",
    language: null,
    isFork: true,
    isSponsorable: false,
    tags: [],
  },
  {
    fullName: "github/gitignore",
    description: "A collection of useful .gitignore templates",
    language: null,
    isSponsorable: false,
    tags: [reference],
  },
  {
    fullName: "python/cpython",
    description: "The Python programming language",
    language: "Python",
    isSponsorable: null,
    tags: [],
  },
].map((repository) => {
  const [ownerLogin, name] = repository.fullName.split("/");

  return {
    ...publicSource,
    ...repository,
    ownerLogin,
    name,
    isSource: !repository.isFork,
  };
});

export const unknownSponsorshipRepos = demoRepositories.flatMap((repo) =>
  repo.isSponsorable === null ? [repo.fullName] : []
);

export const demoOwners = [
  ...new Set(demoRepositories.map((repo) => repo.ownerLogin)),
].toSorted();

export const demoLanguages = [
  ...new Set(
    demoRepositories.flatMap(({ language }) => (language ? [language] : []))
  ),
].toSorted();

function includesSearchTerm(text: string, term: string) {
  return caseFold(text.normalize()).includes(term);
}

export function filterDemoRepositories({
  search,
  ownerLogin,
  languages,
  attributeFilters,
  tagFilter,
}: StarListFilters) {
  const term = caseFold(search.trim().normalize());
  const selectedLanguages = new Set(languages);
  const selectedTags = new Set(tagFilter.tagIds);

  return demoRepositories.filter(
    (repo) =>
      (!term ||
        includesSearchTerm(repo.name, term) ||
        includesSearchTerm(repo.description, term)) &&
      (!ownerLogin || repo.ownerLogin === ownerLogin) &&
      (!selectedLanguages.size ||
        (repo.language !== null && selectedLanguages.has(repo.language))) &&
      repositoryAttributeKeys.every(
        (key) =>
          attributeFilters[key] === undefined ||
          repo[key] === attributeFilters[key]
      ) &&
      ((!selectedTags.size && !tagFilter.includeUntagged) ||
        repo.tags.some((tag) => selectedTags.has(tag.id)) ||
        (tagFilter.includeUntagged && !repo.tags.length))
  );
}

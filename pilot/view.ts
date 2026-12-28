interface Star {
  id: number;
  name: string;
  private: boolean;
  language: string | null;
  starredAt: string;
  sponsorable: boolean | null;
  tags: string[];
}

export interface Library {
  githubId: number;
  evidenceUntil: number;
  privateEnabled: boolean;
  languages: string[];
  tags: string[];
  stars: Star[];
  count: number;
}

export function element(id: string) {
  const node = document.querySelector<HTMLElement>(`#${id}`);

  if (!node) {
    throw new Error("Missing pilot control");
  }

  return node;
}

function field(id: string) {
  const control = element(id);

  if (!(
    control instanceof HTMLInputElement || control instanceof HTMLSelectElement
  )) {
    throw new TypeError("Missing filter");
  }

  return control;
}

export function clearView() {
  for (const id of ["rows", "language", "tag", "count", "identity"]) {
    element(id).replaceChildren();
  }

  field("search").value = "";
  element("library").hidden = true;
  element("logout").hidden = true;
}

export function selection() {
  const params = new URLSearchParams({
    q: field("search").value,
  });

  for (const id of ["language", "tag"]) {
    const { value } = field(id);

    if (value) {
      params.set(id, value);
    }
  }

  return params;
}

function filters(id: string, values: string[], title: string) {
  const select = field(id);
  const previous = select.value;
  select.replaceChildren(
    new Option(title, ""),
    ...values.map((item) => new Option(item, item))
  );

  if (values.includes(previous)) {
    select.value = previous;
  }
}

type Save = (id: number, tags: string[]) => void;

function repository(row: Star, saveTags: Save) {
  const card = document.createElement("article");
  const title = document.createElement("h2");
  const info = document.createElement("small");
  const tags = document.createElement("textarea");
  const save = document.createElement("button");
  title.textContent = row.name;
  info.textContent = [
    row.private ? "Private" : "Public",
    row.language,
    row.starredAt,
    `Sponsorable ${row.sponsorable ?? "unknown"}`,
  ]
    .filter(Boolean)
    .join(" · ");
  tags.id = `tags-${row.id}`;
  tags.setAttribute("aria-label", `Tags for ${row.name}`);
  tags.setAttribute("aria-describedby", "tag-help");
  save.id = `save-${row.id}`;
  tags.value = row.tags.join("\n");
  save.textContent = "Save tags";
  save.addEventListener("click", () => {
    saveTags(
      row.id,
      tags.value
        .split("\n")
        .map((tag) => tag.trim())
        .filter(Boolean)
    );
  });
  card.replaceChildren(title, info, tags, save);

  return card;
}

export function render(data: Library, save: Save) {
  element("library").hidden = false;
  element("logout").hidden = false;
  element("identity").textContent =
    `GitHub #${data.githubId}${data.privateEnabled ? " · Private enabled" : " · Public only"}`;
  element("enable").textContent = data.privateEnabled
    ? "Reconnect private access"
    : "Enable private stars";
  element("disable").hidden = !data.privateEnabled;
  filters("language", data.languages, "All languages");
  filters("tag", data.tags, "All tags");
  element("count").textContent = `${data.count} repositories`;
  const rows = element("rows");

  const focus = rows.contains(document.activeElement)
    ? document.activeElement?.id
    : null;

  rows.replaceChildren(...data.stars.map((star) => repository(star, save)));

  if (focus) {
    (
      document.querySelector<HTMLElement>(`#${focus}`) ?? element("search")
    ).focus({
      preventScroll: true,
    });
  }
}

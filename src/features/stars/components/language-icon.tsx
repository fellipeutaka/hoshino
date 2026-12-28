import { CodeXmlIcon } from "lucide-react";

// Keep only language icons in the build. Each SVG loads when its language is shown.
const icons = import.meta.glob<string>(
  [
    "./{ada,assembly,astro,autohotkey,c,clojure,cmake,coffee,console,cpp,crystal,csharp,css,cuda}.svg",
    "./{d,dart,database,docker,elixir,elm,erlang,fortran,fsharp,gleam,go,godot,graphql}.svg",
    "./{haskell,haxe,hcl,html,java,javascript,json,julia,jupyter,kotlin,less,lisp,lua,luau}.svg",
    "./{makefile,markdown,matlab,mdx,nix,objective-c,objective-cpp,ocaml,odin,pascal,perl,php,powershell,python}.svg",
    "./{r,racket,ruby,rust,salesforce,sass,scala,scheme,solidity,svelte,swift,tex,typescript,typst,vim,vue,webassembly,yaml,zig}.svg",
  ],
  {
    base: "/node_modules/material-icon-theme/icons",
    eager: true,
    exhaustive: true,
    import: "default",
    query: "?no-inline",
  }
);

const aliases = new Map([
  ["Apex", "salesforce"],
  ["C#", "csharp"],
  ["C++", "cpp"],
  ["CoffeeScript", "coffee"],
  ["Dockerfile", "docker"],
  ["F#", "fsharp"],
  ["GDScript", "godot"],
  ["Jupyter Notebook", "jupyter"],
  ["Objective-C++", "objective-cpp"],
  ["SCSS", "sass"],
  ["Shell", "console"],
  ["SQL", "database"],
  ["Vim Script", "vim"],
]);

export function LanguageIcon({ language }: { language: string }) {
  const name = aliases.get(language) ?? language.toLowerCase();
  const src = icons[`./${name}.svg`];

  if (!src) {
    return (
      <CodeXmlIcon
        aria-hidden="true"
        className="text-muted-foreground size-4"
      />
    );
  }

  return <img alt="" className="size-4 shrink-0" src={src} />;
}

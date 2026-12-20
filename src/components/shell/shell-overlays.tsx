"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import { useShell } from "./shell-provider";

const CommandPalette = dynamic(() =>
  import("./command-palette").then((module) => module.CommandPalette),
);
const ShortcutsDialog = dynamic(() =>
  import("./shortcuts-dialog").then((module) => module.ShortcutsDialog),
);

export function ShellOverlays({ isAdmin }: { isAdmin: boolean }) {
  const { paletteOpen, shortcutsOpen } = useShell();
  const [opened, setOpened] = useState({ palette: false, shortcuts: false });

  // Keep each dialog mounted after its first use so closing animations and
  // focus restoration still run, without loading either on every page visit.
  if (
    (paletteOpen && !opened.palette) ||
    (shortcutsOpen && !opened.shortcuts)
  ) {
    setOpened({
      palette: opened.palette || paletteOpen,
      shortcuts: opened.shortcuts || shortcutsOpen,
    });
  }

  return (
    <>
      {(opened.palette || paletteOpen) && <CommandPalette isAdmin={isAdmin} />}
      {(opened.shortcuts || shortcutsOpen) && <ShortcutsDialog />}
    </>
  );
}

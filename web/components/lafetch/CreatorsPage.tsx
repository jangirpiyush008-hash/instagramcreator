"use client";

import { useState } from "react";
import type { MonitoredCreator } from "@/core/lafetch/types";
import { CreatorsTable } from "./CreatorsTable";
import { ImportPanel } from "./ImportPanel";
import { btn } from "./ui";

export function CreatorsWorkspace({ creators, canEdit, openImport, importTab, initialStatus }: { creators: MonitoredCreator[]; canEdit: boolean; openImport: boolean; importTab?: "paste" | "file" | "single"; initialStatus?: string }) {
  const [showImport, setShowImport] = useState(openImport && canEdit);
  return (
    <div className="space-y-4">
      {canEdit && !showImport && (
        <div><button type="button" className={btn.primary} onClick={() => setShowImport(true)}>+ Add creators</button></div>
      )}
      {showImport && <ImportPanel initialTab={importTab} onClose={() => setShowImport(false)} />}
      <CreatorsTable creators={creators} canEdit={canEdit} initialStatus={initialStatus} />
    </div>
  );
}

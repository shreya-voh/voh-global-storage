"use client";

import { use } from "react";
import { FolderView } from "@/components/FolderView";

export default function FolderPage({ params }: { params: Promise<{ folderId: string }> }) {
  const { folderId } = use(params);
  return <FolderView key={folderId} folderId={folderId} />;
}

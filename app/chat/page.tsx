import { connection } from "next/server";
import * as db from "@/lib/db";
import { isComic } from "@/lib/look-server";
import { ChatScene } from "@/components/comic/scenes";
import { ChatView } from "@/components/chat-view";

export default async function ChatPage() {
  await connection();
  // Books what's due first, so an answer agrees with the page you'd check it on.
  await db.materializeRecurring();
  return <ChatView scene={(await isComic()) && <ChatScene />} />;
}

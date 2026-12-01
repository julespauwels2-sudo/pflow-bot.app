/**
 * Numéros autorisés d'un agent WhatsApp (hors restauration), réservé aux administrateurs du bot : seuls ces numéros
 * parlent à l'agent ; les autres (clients du numéro en coexistence) sont laissés à l'équipe dans l'appli.
 * POST { id, numeros: "0690…, +590690…" } : remplace la liste.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { normaliserNumeros } from "@/channels/core/agent-externe";
import { getChannelsRuntime } from "@/channels/core/runtime";
import { checkBotAdmin } from "@/lib/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({ id: z.string().min(1).max(64), numeros: z.string().max(500) });

export async function POST(request: Request) {
  const caller = await checkBotAdmin(request.headers.get("authorization"));
  if (!caller.ok) return NextResponse.json({ error: caller.error }, { status: caller.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Demande invalide." }, { status: 400 });
  const rt = await getChannelsRuntime();
  const canal = (await rt.listAgents()).find((c) => c.id === parsed.data.id);
  if (!canal) return NextResponse.json({ error: "Agent introuvable." }, { status: 404 });
  if (!rt.store.setTestNumeros) return NextResponse.json({ error: "Stockage sans liste de numéros." }, { status: 500 });
  const numeros = normaliserNumeros(parsed.data.numeros);
  if (numeros.length > 10) return NextResponse.json({ error: "10 numéros au plus." }, { status: 400 });
  await rt.store.setTestNumeros(canal.id, numeros);
  console.log(`[agent] ${canal.numeroAffiche ?? canal.accountId} : ${numeros.length} numéro(s) autorisé(s)`);
  return NextResponse.json({ ok: true, numeros: numeros.map((n) => `…${n.slice(-4)}`) });
}

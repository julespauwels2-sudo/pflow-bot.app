# Agent externe : l'assistant WhatsApp du QG Cedyan

Cedyan Energy est un client de PFlow Bots dont le canal n'utilise **ni flux ni IA de PFlow Bots** : chaque message
part vers l'assistant du QG Cedyan (fonction Supabase `agent` du projet Cedyan), qui lit le stock, les paiements en
retard, et prépare des **brouillons** de devis et de SAV. Yann valide toujours dans le QG.

PFlow Bots garde : réception Meta et signature, canal en test (seuls les numéros de la liste passent), vocaux
transcrits, boîte de réception, envoi avec le jeton du client. Les données de Cedyan ne quittent pas son QG.

## Mise en route (phase 1 : Yann seul)

1. Numéro WhatsApp de Cedyan connecté (page « Connecter », ou voie 1 avec un numéro dédié) : un canal est créé, **en test**.
2. Page État : mettre le numéro de Yann (et le tien) dans la liste de test du canal.
3. Générer une clé longue et aléatoire, puis la mettre à deux endroits :
   - Vercel (PFlow Bots) : `AGENT_CEDYAN_CLE=<clé>` et
     `AGENTS_EXTERNES={"<id du canal Cedyan>":{"url":"https://uotqqkhraqxtlssgavlm.supabase.co/functions/v1/agent","cle":"AGENT_CEDYAN_CLE"}}` ;
   - Supabase Cedyan (secrets des fonctions) : `AGENT_CLE=<la même clé>` et `AGENT_NUMEROS=<numéros de Yann et Jules, séparés par des virgules>`.
4. Redéployer PFlow Bots (une variable Vercel ne s'applique qu'au déploiement suivant).
5. Yann écrit au numéro : « Combien il me reste d'onduleurs Huawei ? ».

Sans `AGENTS_EXTERNES`, rien ne change pour les autres canaux. Un numéro qui n'est pas dans `AGENT_NUMEROS` reçoit
une réponse fixe du QG, sans IA.

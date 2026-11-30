# Agent externe : l'assistant WhatsApp du QG Cedyan (agent hors restauration)

Cedyan Energy utilise PFlow Bots pour son numéro WhatsApp, **sans être un client de PFlow Bots** :

- pas de resto dans le CRM (connexion « client hors CRM » : un identifiant propre, relié à aucun resto) ;
- dès qu'il est déclaré dans `AGENTS_EXTERNES`, le canal a **sa propre case** sur la page État, « Agents WhatsApp
  (hors restauration) » (bouton Couper / Remettre en service), à part des canaux des restos ; il n'est pas dans la
  boîte de réception ; dans la liste des connexions il porte le badge « Agent WhatsApp » ;
- ni flux ni IA de PFlow Bots : chaque message part vers l'assistant du QG Cedyan (fonction Supabase `agent` du projet
  Cedyan), qui lit le stock, les paiements en retard, et prépare des **brouillons** de devis et de SAV. Yann valide
  toujours dans le QG.

PFlow Bots garde : réception Meta et signature, transcription des vocaux, envoi avec le jeton de Cedyan, renouvellement
du jeton. La liste de test du canal ne s'applique pas : le QG a sa propre liste (`AGENT_NUMEROS`) et répond aux autres
numéros par un message fixe, sans IA. Les données de Cedyan ne quittent pas son QG.

## Mise en route

1. Page État, carte « Connecter votre WhatsApp » : champ « Client test hors CRM », taper `Cedyan Energy`, générer le lien.
2. Ouvrir le lien avec le compte Facebook de Yann : portefeuille Meta **de Cedyan**, nouveau numéro dédié (SIM neuve,
   jamais mise sur l'appli WhatsApp), code reçu par SMS. Le numéro et sa facturation restent au nom de Cedyan.
3. Si la carte signale l'enregistrement du numéro (PIN), le faire comme pour un resto en parcours classique.
   Relever l'identifiant du canal créé (carte de la connexion, ou demander à Claude).
4. Générer une clé longue et aléatoire (`openssl rand -base64 32`), puis la mettre à deux endroits :
   - Vercel (PFlow Bots) : `AGENT_CEDYAN_CLE=<clé>` et
     `AGENTS_EXTERNES={"<id du canal Cedyan>":{"url":"https://uotqqkhraqxtlssgavlm.supabase.co/functions/v1/agent","cle":"AGENT_CEDYAN_CLE"}}` ;
   - Supabase Cedyan (secrets des fonctions) : `AGENT_CLE=<la même clé>` et `AGENT_NUMEROS=<numéros de Yann et Jules, séparés par des virgules>`.
5. Redéployer PFlow Bots (une variable Vercel ne s'applique qu'au déploiement suivant). Le canal passe dans la case « Agents WhatsApp ».
6. WhatsApp Manager de Cedyan : ajouter un moyen de paiement au nom de Cedyan.
7. Yann écrit au numéro : « Combien il me reste d'onduleurs Huawei ? ».

Sans `AGENTS_EXTERNES`, rien ne change pour les autres canaux. Un futur agent pour un autre secteur suit le même
chemin : connexion « client hors CRM », puis une entrée de plus dans `AGENTS_EXTERNES`.

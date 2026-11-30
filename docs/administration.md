# Administration

Étapes réservées à l'administrateur de Finemix (retirées de l'aide de l'application, qui s'adresse aux utilisateurs).

## Synchronisation entre appareils (Supabase)

1. Dans le projet Supabase, exécuter une fois `supabase/migrations/001_sync.sql` (SQL Editor).
2. Désactiver les inscriptions : Authentication › Sign In / Providers › « Allow new users to sign up ».
3. Pour chaque personne autorisée : Authentication › Users › « Add user » › « Create new user », avec son e-mail, un mot de passe **provisoire** et « Auto Confirm User » coché ; lui transmettre ces identifiants. À sa première connexion, Finemix l'oblige à choisir son propre mot de passe (marque `passwordChosen` dans les métadonnées du compte) avant toute synchronisation ; ses autres sessions sont alors fermées. Ne pas utiliser « Invite user » : le serveur d'e-mails par défaut de Supabase n'écrit qu'aux membres de l'organisation, et Finemix ne lit pas le lien d'invitation.
   - Laisser « Secure password change » désactivé (Authentication › Providers › Email) : sinon un changement de mot de passe plus de 24 h après la connexion exige un code envoyé par e-mail (que le serveur par défaut n'envoie pas aux non-membres).
   - Un compte créé avant cette marque (le vôtre compris) devra aussi choisir un mot de passe à la prochaine ouverture de Finemix.
4. Le déploiement Vercel doit contenir `SUPABASE_URL` et `SUPABASE_PUBLISHABLE_KEY` (posées par l'intégration Supabase). Aucune clé secrète n'est utilisée.

Supabase ne stocke que des enregistrements chiffrés avec la phrase secrète de chaque utilisateur : l'administrateur ne peut lire ni montants, ni libellés, ni noms.

## Connexion bancaire (Enable Banking)

- Chaque utilisateur crée sa propre application Enable Banking (cf. l'aide dans Paramètres).
- Enable Banking refuse `localhost` comme URL de redirection : la connexion à une banque se teste depuis le site déployé (`https://finemix.vercel.app/bank/callback`).

Finemix est une application personnelle qui sera déployée sur Vercel gratuitement (finemix.vercel.app). Finemix permettra de connecter son compte bancaire (LCL, BNP, BoursoBank, Fortuneo, etc.) et voir l'évolution de son budget.

Finemix doit pouvoir permettre de visualiser ses dépenses et ses entrées d'argent via un graphe. De manière générale, il faudra récupérer ce que Finary fait déjà : objectifs, budget et patrimoine notamment.Il faudra trouver un moyen de pouvoir connecter aussi certaines néobanques comme Revolut et Trade Republic.

Le projet sera implémenté avec Nuxt UI. Le style du site n'est pour l'instant pas décidé.

Un utilisateur n'a pas besoin de se connecter car tout sera en local. Cependant, la synchronisation entre appareil devra demander une inscription.

Concernant le budget, il faut que le(s) salaire(s) et les virements entrants soient tout à gauche puis qu'il y ait maximum 2 niveaux (categories/sous-cat) suivants les entrées d'argent. Ex : /abonnements/Spotify. Les dépenses récupérées au niveau des banques ne sont pas connues au départ et doivent être transmise par l'utilisateur. C'est-à-dire que la plupart est dans "dépenses inconnues" puis si l'utilisateur déplace une dépenses vers "voiture" alors toutes les mêmes dépenses passées et futures (pas forcément avec le même prix) seront dans "voiture".

Le patrimoine sera surtout utile pour connaitre le rendement des nos investissements (bourse, crypto, immobilier, etc.) avec pourquoi pas le rendement qui peut surement être récupéré publiquement sur les marchés. Il faut juste qu'on puisse mettre combien a été investis, automatiquement si possible, sinon manuellement en donnant la date des investissements (pour connaitre le rendement et donc la perte ou le gain).
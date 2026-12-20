import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Language = "en" | "fr";
export const LANGUAGES: readonly Language[] = ["en", "fr"];
const STORAGE_KEY = "app-language";

const en = {
  "app.name": "Restaurant Sales & Orders",
  "app.tagline": "Orders, kitchen and sales for your restaurant team.",
  "common.cancel": "Cancel",
  "common.retry": "Try again",
  "common.error": "Something went wrong. Please try again.",
  "common.language": "Language",
  "auth.title": "Staff sign in",
  "auth.subtitle": "Use the account your restaurant owner created for you.",
  "auth.email": "Email",
  "auth.password": "Password",
  "auth.submit": "Sign in",
  "auth.submitting": "Signing in…",
  "auth.invalid": "Wrong email or password.",
  "auth.noRegistration": "There is no self-registration. Ask your restaurant owner for an account.",
  "auth.signOut": "Sign out",
  "noAccess.title": "No access",
  "noAccess.body": "This account is not linked to a restaurant, or it has been deactivated. Ask your restaurant owner.",
  "role.owner": "Owner",
  "role.waiter": "Waiter",
  "role.kitchen_staff": "Kitchen staff",
  "nav.dashboard": "Dashboard",
  "nav.orders": "Orders",
  "nav.kitchen": "Kitchen",
  "nav.payments": "Payments",
  "nav.tables": "Tables",
  "nav.menu": "Menu",
  "nav.staff": "Staff",
  "desc.orders": "Take orders and send them to the kitchen.",
  "desc.kitchen": "Orders sent to the kitchen, ready to prepare.",
  "desc.payments": "Record payments confirmed outside the app.",
  "desc.tables": "Manage the dining tables of the restaurant.",
  "desc.menu": "Manage dishes, drinks and prices.",
  "desc.staff": "Add employees and control who can sign in.",
  "dashboard.welcome": "Welcome",
  "dashboard.signedInAs": "Signed in as",
  "dashboard.sections": "Your sections",
  "section.notBuilt": "This screen is not built yet. Access to it is already limited to the right roles.",
  "staff.add": "Add employee",
  "staff.addTitle": "New employee",
  "staff.addDesc": "The employee signs in with this email and password. Share them in person.",
  "staff.fullName": "Full name",
  "staff.role": "Role",
  "staff.initialPassword": "Initial password",
  "staff.passwordHint": "At least 8 characters.",
  "staff.create": "Create account",
  "staff.creating": "Creating…",
  "staff.created": "Employee account created.",
  "staff.emailExists": "An account with this email already exists.",
  "staff.forbidden": "Only owners can add employees.",
  "staff.invalid": "Check the name, email and password.",
  "staff.name": "Name",
  "staff.active": "Active",
  "staff.you": "you",
  "staff.empty": "No employees yet.",
  "staff.updated": "Employee updated.",
} as const;

export type MessageKey = keyof typeof en;

const fr: Record<MessageKey, string> = {
  "app.name": "Ventes & Commandes Restaurant",
  "app.tagline": "Commandes, cuisine et ventes pour l'équipe de votre restaurant.",
  "common.cancel": "Annuler",
  "common.retry": "Réessayer",
  "common.error": "Une erreur s'est produite. Veuillez réessayer.",
  "common.language": "Langue",
  "auth.title": "Connexion du personnel",
  "auth.subtitle": "Utilisez le compte créé pour vous par le propriétaire du restaurant.",
  "auth.email": "E-mail",
  "auth.password": "Mot de passe",
  "auth.submit": "Se connecter",
  "auth.submitting": "Connexion…",
  "auth.invalid": "E-mail ou mot de passe incorrect.",
  "auth.noRegistration": "Il n'y a pas d'inscription libre. Demandez un compte au propriétaire du restaurant.",
  "auth.signOut": "Se déconnecter",
  "noAccess.title": "Accès refusé",
  "noAccess.body": "Ce compte n'est lié à aucun restaurant, ou il a été désactivé. Adressez-vous au propriétaire du restaurant.",
  "role.owner": "Propriétaire",
  "role.waiter": "Serveur",
  "role.kitchen_staff": "Personnel de cuisine",
  "nav.dashboard": "Tableau de bord",
  "nav.orders": "Commandes",
  "nav.kitchen": "Cuisine",
  "nav.payments": "Paiements",
  "nav.tables": "Tables",
  "nav.menu": "Menu",
  "nav.staff": "Personnel",
  "desc.orders": "Prendre les commandes et les envoyer en cuisine.",
  "desc.kitchen": "Commandes envoyées en cuisine, à préparer.",
  "desc.payments": "Enregistrer les paiements confirmés hors de l'application.",
  "desc.tables": "Gérer les tables du restaurant.",
  "desc.menu": "Gérer les plats, les boissons et les prix.",
  "desc.staff": "Ajouter des employés et contrôler qui peut se connecter.",
  "dashboard.welcome": "Bienvenue",
  "dashboard.signedInAs": "Connecté en tant que",
  "dashboard.sections": "Vos sections",
  "section.notBuilt": "Cet écran n'est pas encore construit. Son accès est déjà limité aux bons rôles.",
  "staff.add": "Ajouter un employé",
  "staff.addTitle": "Nouvel employé",
  "staff.addDesc": "L'employé se connecte avec cet e-mail et ce mot de passe. Transmettez-les en personne.",
  "staff.fullName": "Nom complet",
  "staff.role": "Rôle",
  "staff.initialPassword": "Mot de passe initial",
  "staff.passwordHint": "Au moins 8 caractères.",
  "staff.create": "Créer le compte",
  "staff.creating": "Création…",
  "staff.created": "Compte employé créé.",
  "staff.emailExists": "Un compte existe déjà avec cet e-mail.",
  "staff.forbidden": "Seuls les propriétaires peuvent ajouter des employés.",
  "staff.invalid": "Vérifiez le nom, l'e-mail et le mot de passe.",
  "staff.name": "Nom",
  "staff.active": "Actif",
  "staff.you": "vous",
  "staff.empty": "Aucun employé pour le moment.",
  "staff.updated": "Employé mis à jour.",
};

const messages: Record<Language, Record<MessageKey, string>> = { en, fr };

interface I18nValue {
  lang: Language;
  setLang: (lang: Language) => void;
  t: (key: MessageKey) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  // Starts in English so server and first client render match; the saved choice loads after mount.
  const [lang, setLangState] = useState<Language>("en");

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === "en" || stored === "fr") setLangState(stored);
      else if (navigator.language.toLowerCase().startsWith("fr")) setLangState("fr");
    } catch {
      /* storage blocked: keep English */
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: Language) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage blocked */
    }
  }, []);

  const value = useMemo<I18nValue>(
    () => ({ lang, setLang, t: (key) => messages[lang][key] }),
    [lang, setLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used inside LanguageProvider");
  return value;
}

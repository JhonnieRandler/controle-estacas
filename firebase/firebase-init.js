/* Firebase do projeto otws-csd — inicialização única, reutilizável por qualquer controle/aplicação.
   Copie a pasta firebase/ (firebase-init.js + controles.js) para outra aplicação e crie um módulo
   próprio do controle (como dragagem.js) com o mapeamento dos dados.
   A apiKey do Firebase Web é pública por natureza: quem protege os dados são as regras do Firestore
   (firestore.rules). */
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { initializeFirestore, getFirestore } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

export const VERSAO_SDK = "13.4.0";
export const firebaseConfig = {
  apiKey: "AIzaSyBiTReqdLq8HfzmCq4gjkbhdc1OJLuN4Cc",
  authDomain: "otws-csd.firebaseapp.com",
  projectId: "otws-csd",
  storageBucket: "otws-csd.firebasestorage.app",
  messagingSenderId: "1052837386070",
  appId: "1:1052837386070:web:ff732925661b9800b968f7",
  measurementId: "G-B8ZYVGVMD1",
};

export const app = getApps()[0] || initializeApp(firebaseConfig);

// Banco "(default)" do Cloud Firestore. Campos undefined são ignorados em vez de dar erro.
export const db = (() => {
  try { return initializeFirestore(app, { ignoreUndefinedProperties: true }); }
  catch (e) { return getFirestore(app); }      // já inicializado por outro módulo
})();

// Analytics (como no script do console): só fora do localhost e se o navegador suportar.
export async function ligarAnalytics() {
  if (/^(localhost|127\.|\[::1\])/.test(location.hostname)) return null;
  const m = await import(`https://www.gstatic.com/firebasejs/${VERSAO_SDK}/firebase-analytics.js`);
  return (await m.isSupported()) ? m.getAnalytics(app) : null;
}

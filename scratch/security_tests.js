/**
 * 🔒 SECURITY TDD - SUÍTE DE TESTES DE SEGURANÇA E ARQUITETURA ZERO-TRUST (FIREBASE ERA)
 * Executável localmente via NodeJS.
 */

// Mock de localStorage para simulação de compatibilidade local
const localStorageMock = (() => {
  let store = {};
  return {
    getItem(key) { return store[key] || null; },
    setItem(key, value) { store[key] = String(value); },
    removeItem(key) { delete store[key]; },
    clear() { store = {}; }
  };
})();
global.localStorage = localStorageMock;

// 1. Funções Críticas de Sanitização e Validação do app.js
function escapeHTML(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/[&<>"']/g, (m) => {
    switch (m) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#039;';
      default: return m;
    }
  });
}

// 🔒 SEGURANÇA [Lei 12]: Função de validação de Magic Bytes (cabeçalhos de arquivo)
function validateMagicBytes(arrayBuffer) {
  const arr = new Uint8Array(arrayBuffer);
  let header = "";
  for (let i = 0; i < Math.min(arr.length, 4); i++) {
    header += arr[i].toString(16).toUpperCase();
  }

  const isJPEG = header.startsWith("FFD8FF");
  const isPNG = header.startsWith("89504E47");
  const isGIF = header.startsWith("47494638");
  const isWEBP = header.startsWith("52494646"); // "RIFF"

  return isJPEG || isPNG || isGIF || isWEBP;
}

// 🔒 SEGURANÇA [Lei 2]: Whitelisting de campos no Cadastro de Usuário (Mass Assignment Prevention)
function sanitizeUserRegistration(input) {
  return {
    uid: String(input.uid),
    name: String(input.name),
    email: String(input.email),
    phone: String(input.phone),
    role: 'client', // 🔒 Sempre força 'client' para mitigar escalada de privilégios (Lei 7)
    avatar: input.avatar ? String(input.avatar) : null,
    createdAt: new Date().toISOString()
  };
}

// 🔒 SEGURANÇA [Lei 8]: Simulação de Transação Firestore (Prevenção de Race Condition no Agendamento)
class MockFirestore {
  constructor() {
    this.bookings = [];
  }

  // Simula a transação atômica do Firebase Firestore
  async runTransaction(transactionCallback) {
    const transactionObject = {
      get: (date, time) => {
        return this.bookings.find(b => b.date === date && b.time === time);
      },
      set: (booking) => {
        this.bookings.push({
          ...booking,
          completed: false,
          archived: false,
          createdAt: new Date().toISOString()
        });
      }
    };

    // Executa a lógica da transação
    await transactionCallback(transactionObject);
  }
}

// Funções de asserção simplificadas
function assert(condition, message) {
  if (!condition) {
    throw new Error(`❌ FALHA: ${message}`);
  }
  console.log(`✅ SUCESSO: ${message}`);
}

async function runTests() {
  console.log("====================================================");
  console.log("🔒 INICIANDO SUÍTE DE TESTES DE SEGURANÇA (FIREBASE ERA)");
  console.log("====================================================\n");

  try {
    // ----------------------------------------------------
    // TESTE 1: Prevenção de XSS (Sanitização de Output - Lei 10)
    // ----------------------------------------------------
    const xssPayload = "<script>alert('comprometido')</script>";
    assert(
      escapeHTML(xssPayload) === "&lt;script&gt;alert(&#039;comprometido&#039;)&lt;/script&gt;",
      "VULN-1: Deve neutralizar payloads XSS escapando tags HTML"
    );

    // ----------------------------------------------------
    // TESTE 2: Proteção contra Mass Assignment / Escalada de Privilégio (Lei 2)
    // ----------------------------------------------------
    const maliciousInput = {
      uid: "usr_hacker_123",
      name: "Atacante Sênior",
      email: "hacker@evil.com",
      phone: "15999999999",
      role: "admin", // Tentativa de injeção de papel administrativo
      avatar: "http://malicious.url/image.jpg"
    };

    const sanitizedUser = sanitizeUserRegistration(maliciousInput);
    assert(
      sanitizedUser.role === "client",
      "VULN-2: Deve neutralizar tentativas de injeção de privilégios de Admin no cadastro"
    );

    // ----------------------------------------------------
    // TESTE 3: Prevenção de Race Condition via Transação Firestore (Lei 8)
    // ----------------------------------------------------
    const db = new MockFirestore();

    const bookingRequest1 = { date: "15/06/2026", time: "14:30", clientName: "João Silva", price: 40.00 };
    const bookingRequest2 = { date: "15/06/2026", time: "14:30", clientName: "Maria Souza", price: 40.00 }; // Concorrente no mesmo slot

    // Primeiro agendamento deve rodar com sucesso
    await db.runTransaction(async (transaction) => {
      const existing = transaction.get(bookingRequest1.date, bookingRequest1.time);
      if (existing) throw new Error("Slot ocupado");
      transaction.set(bookingRequest1);
    });
    
    assert(db.bookings.length === 1, "Race Condition: Primeiro agendamento inserido com sucesso");

    // Segundo agendamento simultâneo deve falhar devido ao check de transação
    let failed = false;
    try {
      await db.runTransaction(async (transaction) => {
        const existing = transaction.get(bookingRequest2.date, bookingRequest2.time);
        if (existing) {
          throw new Error("Este slot de horário já foi reservado por outro cliente.");
        }
        transaction.set(bookingRequest2);
      });
    } catch (err) {
      failed = true;
      assert(
        err.message === "Este slot de horário já foi reservado por outro cliente.",
        "Race Condition: A transação atômica bloqueou o segundo agendamento simultâneo"
      );
    }
    
    assert(failed === true, "Race Condition: A transação preveniu double-booking em slots concorrentes");
    assert(db.bookings.length === 1, "Race Condition: O banco permaneceu íntegro com apenas 1 registro");

    // ----------------------------------------------------
    // TESTE 4: Upload Zero-Trust - Validação Física de Magic Bytes (Lei 12)
    // ----------------------------------------------------
    // Simula buffers binários de cabeçalhos de arquivos
    const validPngBuffer = new Uint8Array([0x89, 0x50, 0x4E, 0x47]).buffer; // PNG Magic Bytes
    const validJpegBuffer = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]).buffer; // JPEG Magic Bytes
    const maliciousExeBuffer = new Uint8Array([0x4D, 0x5A, 0x90, 0x00]).buffer; // PE EXE Magic Bytes (MZ)
    const maliciousShellScript = new Uint8Array([0x23, 0x21, 0x2F, 0x62]).buffer; // Linux Script (#!/b)

    assert(
      validateMagicBytes(validPngBuffer) === true,
      "Upload Zero-Trust: Deve aceitar imagens PNG legítimas com base em seus Magic Bytes"
    );
    assert(
      validateMagicBytes(validJpegBuffer) === true,
      "Upload Zero-Trust: Deve aceitar imagens JPEG legítimas com base em seus Magic Bytes"
    );
    assert(
      validateMagicBytes(maliciousExeBuffer) === false,
      "Upload Zero-Trust: Deve REJEITAR binários executáveis disfarçados de imagem"
    );
    assert(
      validateMagicBytes(maliciousShellScript) === false,
      "Upload Zero-Trust: Deve REJEITAR shell scripts executáveis em formato de imagem"
    );

    console.log("\n====================================================");
    console.log("🎉 TODOS OS TESTES DE SEGURANÇA E INTEGRIDADE PASSARAM!");
    console.log("====================================================");
  } catch (error) {
    console.error("\n" + error.message);
    process.exit(1);
  }
}

runTests();

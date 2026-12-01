import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import env from "../../../config/env.js";
import repository from "./rondasCorpLogin.repository.js";

/**
 * =====================================================
 * NORMALIZAÇÃO DOS CRs
 * =====================================================
 */
function normalizarCRs(cr) {
  if (cr === null || cr === undefined) {
    return [];
  }

  const valores = Array.isArray(cr) ? cr : [cr];

  return [
    ...new Set(
      valores
        .flatMap(valor => String(valor ?? "").split(","))
        .map(valor => valor.trim())
        .filter(valor => /^\d+$/.test(valor))
    ),
  ];
}

class RondasCorpLoginService {
  /**
   * Login da aplicação Rondas Corp
   * - NÃO recebe CR do frontend
   * - NÃO retorna dados do usuário
   * - CRs são obtidos exclusivamente do banco
   */
  async login({ email, senha }) {
    const erroLogin = "Credenciais inválidas";

    // 1️⃣ Buscar usuário SOMENTE pelo email
    const usuario = await repository.findByEmail(email);

    if (!usuario || !usuario.ativo) {
      throw new Error(erroLogin);
    }

    // 2️⃣ Validar senha
    const senhaValida = await bcrypt.compare(
      senha,
      usuario.senha_hash
    );

    if (!senhaValida) {
      throw new Error(erroLogin);
    }

    // 3️⃣ Obter todos os CRs autorizados
    // Compatibilidade com usuários antigos
    const crs = normalizarCRs(
      usuario.crs ?? usuario.cr
    );

    if (crs.length === 0) {
      throw new Error("Nenhum CR autorizado no perfil");
    }

    // 4️⃣ Atualizar último login
    await repository.updateLastLogin(usuario.id);

    // 5️⃣ Gerar token JWT com todos os CRs
    const token = jwt.sign(
      {
        id: usuario.id,
        app: "RONDAS_CORP",

        // CR principal — compatibilidade
        cr: usuario.cr,

        // Todos os CRs autorizados
        crs: crs,
      },
      env.JWT_SECRET,
      {
        expiresIn: "8h",
      },
    );

    // 6️⃣ Retornar SOMENTE o token
    return { token };
  }

  /**
   * Registro de usuário da aplicação Rondas Corp
   * - CR inicial definido no registro
   * - CRs adicionais administrados no banco
   */
  async registrar({ nome, email, senha, cr }) {
    // 1️⃣ Verificar duplicidade por email
    const existente = await repository.findByEmail(email);

    if (existente) {
      throw new Error("Usuário já cadastrado");
    }

    // 2️⃣ Validar CR inicial
    const crInicial = String(cr ?? "").trim();

    if (!/^\d+$/.test(crInicial)) {
      throw new Error("CR inválido");
    }

    // 3️⃣ Gerar hash da senha
    const senhaHash = await bcrypt.hash(senha, 10);

    // 4️⃣ Criar usuário
    await repository.createUser({
      nome,
      email,
      senhaHash,
      cr: crInicial,
    });

    // 5️⃣ Não retornar dados sensíveis
    return {
      sucesso: true,
    };
  }
}

export default new RondasCorpLoginService();

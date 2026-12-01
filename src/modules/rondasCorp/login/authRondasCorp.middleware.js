import jwt from "jsonwebtoken";
import env from "../../../config/env.js";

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

/**
 * =====================================================
 * AUTENTICAÇÃO RONDAS CORP
 * =====================================================
 */
export function authRondasCorp(req, res, next) {
  console.log("🛡️ AUTH RONDAS | HIT", {
    method: req.method,
    path: req.originalUrl,
  });

  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({
      message: "Token da Rondas Corp não fornecido",
    });
  }

  const parts = authHeader.split(" ");

  if (parts.length !== 2 || parts[0] !== "Bearer") {
    return res.status(401).json({
      message: "Formato de token inválido",
    });
  }

  const token = parts[1];

  try {
    // 1️⃣ Validar assinatura e validade do token
    const decoded = jwt.verify(
      token,
      env.JWT_SECRET
    );

    // 2️⃣ Validar aplicação
    if (decoded.app !== "RONDAS_CORP") {
      return res.status(403).json({
        message: "Token não pertence à aplicação Rondas Corp",
      });
    }

    // 3️⃣ Validar identificação
    if (!decoded.id) {
      return res.status(403).json({
        message: "Usuário não identificado no token",
      });
    }

    // 4️⃣ Obter todos os CRs autorizados
    // Fallback para tokens antigos
    const crs = normalizarCRs(
      decoded.crs ?? decoded.cr
    );

    if (crs.length === 0) {
      return res.status(403).json({
        message: "Nenhum CR autorizado no token",
      });
    }

    // 5️⃣ Disponibilizar perfil para os Controllers
    req.user = {
      id: decoded.id,

      // CR principal
      cr: decoded.cr ?? crs[0],

      // Todos os CRs autorizados
      crs: crs,
    };

    console.log("✅ AUTH RONDAS | OK", {
      id: req.user.id,
      cr: req.user.cr,
      crs: req.user.crs,
    });

    return next();

  } catch (err) {
    console.error(
      "❌ AUTH RONDAS | JWT ERROR:",
      err.message
    );

    return res.status(401).json({
      message: "Token inválido ou expirado",
    });
  }
}

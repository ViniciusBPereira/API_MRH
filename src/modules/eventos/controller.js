import {compartilhada} from '../regulatorio/sessao-central.js';
import {webPronto,enviarWhatsAppWeb} from '../regulatorio/whatsapp-web.js';
import { randomUUID } from 'node:crypto';
import pool from '../../config/db.js';
const limparTexto = (valor, limite = 180) =>
  typeof valor === "string" ? valor.trim().slice(0, limite) : "";

const normalizarNome = (valor) =>
  limparTexto(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\s+/g, " ");

const somenteDigitos = (valor) =>
  String(valor ?? "").replace(/\D/g, "");

const usuarioDaRequisicao = (req) =>
  limparTexto(
    req.user?.nome ||
      req.user?.name ||
      String(req.user?.id || "Recepção"),
    100,
  );

class ErroValidacao extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}


function registrarHistorico(
  estado,
  req,
  acao,
  detalhe = {},
) {
  estado.history.push({
    id: randomUUID(),
    at: new Date().toISOString(),
    by: usuarioDaRequisicao(req),
    action: acao,
    ...detalhe,
  });

  if (estado.history.length > 3000) {
    estado.history = estado.history.slice(-3000);
  }
}



function resumoPublico(estado) {
  // O histórico detalhado fica guardado no servidor,
  // sem ser exposto na interface.

  const { history, ...dados } = estado;

  return dados;
}



function convidadoPorId(estado, id) {
  const convidado = estado.guests.find(
    (item) => item.id === id,
  );

  if (!convidado) {
    throw new ErroValidacao(
      404,
      "Convidado não encontrado.",
    );
  }

  return convidado;
}

function gerentePorId(estado, id) {
  const gerente = estado.managers.find(
    (item) => item.id === id,
  );

  if (!gerente) {
    throw new ErroValidacao(
      404,
      "Gerente não encontrado.",
    );
  }

  return gerente;
}



function validarConvidado(
  entrada,
  gerentes,
  existente = null,
) {
  const name = limparTexto(entrada?.name, 180);

  const group = entrada?.group;

  const detail = limparTexto(entrada?.detail, 180);

  const clientGroup =
    group === "cliente"
      ? limparTexto(
          entrada?.clientGroup || detail,
          160,
        )
      : "";

  const managerId =
    group === "cliente"
      ? limparTexto(entrada?.managerId, 100) || null
      : null;

  if (
    name.length < 2 ||
    !["interno", "cliente"].includes(group)
  ) {
    throw new ErroValidacao(
      400,
      "Informe o nome e uma categoria válida.",
    );
  }

  if (
    managerId &&
    !gerentes.some((g) => g.id === managerId)
  ) {
    throw new ErroValidacao(
      400,
      "Gerente não encontrado.",
    );
  }

  return {
    ...(existente || {
      id: randomUUID(),
      arrivedAt: null,
      noticeOpenedAt: null,
      source: "Cadastro manual",
    }),

    name,
    group,
    detail,
    clientGroup,
    managerId,
  };
}



function validarNomeUnico(
  estado,
  convidado,
  ignorarId = "",
) {
  const repetido = estado.guests.some(
    (item) =>
      item.id !== ignorarId &&
      item.group === convidado.group &&
      normalizarNome(item.name) ===
        normalizarNome(convidado.name),
  );

  if (repetido) {
    throw new ErroValidacao(
      409,
      "Já existe um convidado com esse nome e categoria.",
    );
  }
}



function validarGerente(
  entrada,
  existente = null,
) {
  const name = limparTexto(entrada?.name, 90);

  let phone = somenteDigitos(entrada?.phone);

  if (
    phone.length === 10 ||
    phone.length === 11
  ) {
    phone = `55${phone}`;
  }

  if (!name) {
    throw new ErroValidacao(
      400,
      "Informe o nome do gerente.",
    );
  }

  if (
    phone &&
    !/^\d{12,15}$/.test(phone)
  ) {
    throw new ErroValidacao(
      400,
      "WhatsApp inválido. Informe país, DDD e número.",
    );
  }

  // "verified" indica apenas conferência humana.
  // Não valida o número pela Meta.

  const verified = Boolean(
    entrada?.verified && phone,
  );

  return {
    ...(existente || {
      id: randomUUID(),
      source: "Cadastro manual",
    }),

    name,
    phone,
    verified,
  };
}



function aplicarAcao(
  estado,
  req,
  acao,
  entrada,
) {
  const id = limparTexto(entrada.id, 100);

  switch (acao) {

    

    case "listar": {
      return {
        alterou: false,
        data: {...resumoPublico(estado),whatsappCentral:compartilhada()},
      };
    }

    

    case "adicionarConvidado": {
      const convidado = validarConvidado(
        entrada,
        estado.managers,
      );

      validarNomeUnico(
        estado,
        convidado,
      );

      estado.guests.push(convidado);

      registrarHistorico(
        estado,
        req,
        "convidado_adicionado",
        {
          guestId: convidado.id,
          name: convidado.name,
        },
      );

      return {
        alterou: true,
        data: convidado,
        status: 201,
      };
    }

    

    case "adicionarConvidadosLote": {
      const nomes = entrada.names;

      if (
        !Array.isArray(nomes) ||
        nomes.length < 1 ||
        nomes.length > 500
      ) {
        throw new ErroValidacao(
          400,
          "Informe entre 1 e 500 nomes.",
        );
      }

      if (
        !["interno", "cliente"].includes(
          entrada.group,
        )
      ) {
        throw new ErroValidacao(
          400,
          "Categoria inválida.",
        );
      }

      const adicionados = [];

      for (const item of nomes) {
        const name = limparTexto(item, 180);

        if (name.length < 2) {
          continue;
        }

        const convidado = validarConvidado(
          {
            name,
            group: entrada.group,
            detail: entrada.detail,
            clientGroup: entrada.clientGroup,
            managerId: entrada.managerId,
          },
          estado.managers,
        );

        const existe = estado.guests.some(
          (outro) =>
            outro.group === convidado.group &&
            normalizarNome(outro.name) ===
              normalizarNome(convidado.name),
        );

        if (existe) {
          continue;
        }

        estado.guests.push(convidado);
        adicionados.push(convidado);
      }

      if (adicionados.length) {
        registrarHistorico(
          estado,
          req,
          "convidados_em_lote",
          {
            count: adicionados.length,
          },
        );
      }

      return {
        alterou: adicionados.length > 0,
        data: {
          added: adicionados.length,
        },
        status: 201,
      };
    }

    

    case "importarConvidadosPlanilha": {
      const rows = entrada.guests;

      if (
        !Array.isArray(rows) ||
        rows.length === 0 ||
        rows.length > 500
      ) {
        throw new ErroValidacao(
          400,
          "Importe entre 1 e 500 convidados por vez.",
        );
      }

      let added = 0;
      let skipped = 0;
      let managersAdded = 0;

      const known = new Set(
        estado.guests.map(
          (g) =>
            `${g.group}|${normalizarNome(g.name)}`,
        ),
      );

      for (const item of rows) {
        const name = limparTexto(
          item?.name,
          180,
        );

        if (name.length < 2) {
          skipped++;
          continue;
        }

        const group =
          item?.group === "cliente"
            ? "cliente"
            : "interno";

        const key =
          `${group}|${normalizarNome(name)}`;

        if (known.has(key)) {
          skipped++;
          continue;
        }

        

        const managerName =
          group === "cliente"
            ? limparTexto(
                item?.managerName,
                90,
              )
            : "";

        let managerId = null;

        if (managerName) {
          let manager = estado.managers.find(
            (m) =>
              normalizarNome(m.name) ===
              normalizarNome(managerName),
          );

          if (!manager) {
            let phone = somenteDigitos(
              item?.managerPhone,
            );

            if (
              phone.length === 10 ||
              phone.length === 11
            ) {
              phone = `55${phone}`;
            }

            if (
              phone &&
              !/^\d{12,15}$/.test(phone)
            ) {
              phone = "";
            }

            manager = {
              id: randomUUID(),
              name: managerName,
              phone,
              verified: false,
              source: "Importação de planilha",
            };

            estado.managers.push(manager);

            managersAdded++;
          }

          managerId = manager.id;
        }

        

        const detail = limparTexto(
          item?.detail,
          180,
        );

        const clientGroup =
          group === "cliente"
            ? limparTexto(
                item?.clientGroup || detail,
                160,
              )
            : "";

        const guest = validarConvidado(
          {
            name,
            group,
            detail,
            clientGroup,
            managerId,
          },
          estado.managers,
        );

        guest.source = "Importação de planilha";

        estado.guests.push(guest);

        known.add(key);

        added++;
      }

      

      if (added || managersAdded) {
        registrarHistorico(
          estado,
          req,
          "planilha_importada",
          {
            added,
            skipped,
            managersAdded,
          },
        );
      }

      return {
        alterou:
          added > 0 ||
          managersAdded > 0,

        data: {
          added,
          skipped,
          managersAdded,
        },

        status: 200,
      };
    }

    

    case "editarConvidado": {
      const atual = convidadoPorId(
        estado,
        id,
      );

      const proximo = validarConvidado(
        entrada,
        estado.managers,
        atual,
      );

      validarNomeUnico(
        estado,
        proximo,
        atual.id,
      );

      Object.assign(
        atual,
        proximo,
      );

      registrarHistorico(
        estado,
        req,
        "convidado_editado",
        {
          guestId: atual.id,
          name: atual.name,
        },
      );

      return {
        alterou: true,
        data: atual,
      };
    }

    

    case "excluirConvidado": {
      const atual = convidadoPorId(
        estado,
        id,
      );

      estado.guests = estado.guests.filter(
        (item) => item.id !== id,
      );

      registrarHistorico(
        estado,
        req,
        "convidado_excluido",
        {
          guestId: id,
          name: atual.name,
          wasPresent: Boolean(
            atual.arrivedAt,
          ),
        },
      );

      return {
        alterou: true,
        data: {
          id,
          removed: true,
        },
      };
    }

    

    case "definirPresenca": {
      const atual = convidadoPorId(
        estado,
        id,
      );

      if (
        typeof entrada.presente !== "boolean"
      ) {
        throw new ErroValidacao(
          400,
          "Informe presente: true ou false.",
        );
      }

      

      if (
        Boolean(atual.arrivedAt) ===
        entrada.presente
      ) {
        return {
          alterou: false,
          data: atual,
        };
      }

      

      atual.arrivedAt =
        entrada.presente
          ? new Date().toISOString()
          : null;

      // Uma correção de presença também reinicia
      // o indicador de conversa aberta.

      atual.noticeOpenedAt = null;

      registrarHistorico(
        estado,
        req,
        entrada.presente
          ? "checkin_confirmado"
          : "checkin_desfeito",
        {
          guestId: id,
          name: atual.name,
        },
      );

      return {
        alterou: true,
        data: atual,
      };
    }

    

    case "enviarWhatsappGerente":
    case "registrarWhatsappAberto": {
      const atual = convidadoPorId(
        estado,
        id,
      );

      if (!atual.arrivedAt) {
        throw new ErroValidacao(
          409,
          "Confirme a chegada primeiro.",
        );
      }

      if (
        atual.group !== "cliente"
      ) {
        throw new ErroValidacao(
          400,
          "Somente clientes podem notificar gerentes.",
        );
      }

      const gerente = gerentePorId(
        estado,
        atual.managerId,
      );

      if (
        !gerente.verified ||
        !gerente.phone
      ) {
        throw new ErroValidacao(
          400,
          "Confira e valide o WhatsApp do gerente.",
        );
      }

      if(acao==='enviarWhatsappGerente'){
        if(!compartilhada())throw new ErroValidacao(409,'Sessões compartilhadas desativadas.');
        if(!webPronto())throw new ErroValidacao(503,'WhatsApp da plataforma desconectado.');
        if(atual.avisoCentral===atual.arrivedAt)throw new ErroValidacao(409,'Aviso já solicitado para esta chegada. Confira o WhatsApp antes de repetir.');
        const hora=new Date(atual.arrivedAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'});
        const texto=['GRUPO GPS | CHECK-IN','','Olá, '+gerente.name+'!','',
          'O cliente '+atual.name+', da empresa '+(atual.clientGroup||atual.detail||'não informada')+', chegou ao evento '+(estado.eventTitle||'Grupo GPS')+' às '+hora+'.','','Recepção Grupo GPS.'].join('\n');
        atual.avisoCentral=atual.arrivedAt;
        registrarHistorico(estado,req,'aviso_whatsapp_solicitado',{guestId:id,managerId:gerente.id});
        return {alterou:true,aviso:{telefone:gerente.phone,texto}};
      }
      atual.noticeOpenedAt =
        new Date().toISOString();

      registrarHistorico(
        estado,
        req,
        "conversa_whatsapp_aberta",
        {
          guestId: id,
          managerId: gerente.id,
        },
      );

      return {
        alterou: true,
        data: atual,
      };
    }

    

    case "adicionarGerente": {
      const gerente = validarGerente(
        entrada,
      );

      estado.managers.push(gerente);

      registrarHistorico(
        estado,
        req,
        "gerente_adicionado",
        {
          managerId: gerente.id,
          name: gerente.name,
        },
      );

      return {
        alterou: true,
        data: gerente,
        status: 201,
      };
    }

    

    case "editarGerente": {
      const atual = gerentePorId(
        estado,
        id,
      );

      const proximo = validarGerente(
        entrada,
        atual,
      );

      Object.assign(
        atual,
        proximo,
      );

      registrarHistorico(
        estado,
        req,
        "gerente_editado",
        {
          managerId: id,
          name: atual.name,
        },
      );

      return {
        alterou: true,
        data: atual,
      };
    }

    

    case "excluirGerente": {
      const gerente = gerentePorId(
        estado,
        id,
      );

      const possuiClientes =
        estado.guests.some(
          (item) =>
            item.managerId === id,
        );

      if (possuiClientes) {
        throw new ErroValidacao(
          409,
          "Este gerente possui clientes vinculados. Reatribua-os antes de excluir.",
        );
      }

      estado.managers =
        estado.managers.filter(
          (item) => item.id !== id,
        );

      registrarHistorico(
        estado,
        req,
        "gerente_excluido",
        {
          managerId: id,
          name: gerente.name,
        },
      );

      return {
        alterou: true,
        data: {
          id,
          removed: true,
        },
      };
    }

    

    case "editarEvento": {
      const eventTitle = limparTexto(
        entrada.eventTitle,
        90,
      );

      if (!eventTitle) {
        throw new ErroValidacao(
          400,
          "Nome do evento inválido.",
        );
      }

      estado.eventTitle = eventTitle;

      registrarHistorico(
        estado,
        req,
        "evento_editado",
        {
          eventTitle,
        },
      );

      return {
        alterou: true,
        data: {
          eventTitle,
        },
      };
    }

    

    default:
      throw new ErroValidacao(
        400,
        "Ação inválida para /api/melhorias.",
      );
  }
}
export async function presence(req,res) {
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const {rows}=await client.query("SELECT state FROM platform_events WHERE id='principal' FOR UPDATE");
    if(!rows.length) throw new Error('Execute as migrações.');
    const state=rows[0].state;
    const result=aplicarAcao(state,req,req.body.acao,req.body);
    if(result.alterou){
      state.revision=(state.revision || 0)+1;state.updatedAt=new Date().toISOString();
      await client.query("UPDATE platform_events SET state=$1,updated_at=now() WHERE id='principal'",[JSON.stringify(state)]);
    }
    await client.query('COMMIT');
    if(result.aviso){
      const entrega=await enviarWhatsAppWeb(result.aviso.telefone,result.aviso.texto);
      return res.json({sucesso:true,data:{resultado:entrega.estado},revision:state.revision});
    }
    res.status(result.status || 200).json({sucesso:true,data:result.data,revision:state.revision});
  }catch(error){
    await client.query('ROLLBACK');
    res.status(error instanceof ErroValidacao ? error.status : 500).json({sucesso:false,mensagem:error instanceof ErroValidacao ? error.message : 'Não foi possível processar a lista de presença.'});
  }finally{client.release();}
}

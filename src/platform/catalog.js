export const applications = [
  {id:'rh',name:'RH',description:'Entrevistas de desligamento',permissions:['view','operar','sincronizar','respostas']},
  {id:'seguranca',name:'Segurança do Trabalho',description:'Comunicação e acompanhamento de acidentes',permissions:['view','tratar','configurar']},
  {id:'regulatorio',name:'Regulatório',description:'Não conformidades de PF - Auditoria',permissions:['view','tratar','cobrar','gesp','gesp_aprovar','gesp_gerenciar']},
  {id:'asos',name:'ASOs',description:'Cobrança de ASOs vencidos e a vencer por gerente',permissions:['view','operar','enviar','configurar']},
  { id: 'automacoes', name: 'Automatizações', description: 'Execução e acompanhamento de robôs', permissions: ['view','operate','manage','logs','monitor'] },
  { id: 'rondas', name: 'Rondas Inova', description: 'Hospital da Mulher', permissions: ['view', 'export'] },
  { id: 'radar360', name: 'BP(Radar 360)', description: 'Gestão e acompanhamento de contratos', permissions: ['view', 'contracts', 'visits', 'tracking', 'actions', 'punctual'] },
  { id: 'eventos', name: 'Lista de Presença Evento', description: 'Convidados, recepção e check-in', permissions: ['view', 'checkin', 'manage', 'export'] },
];
export function hasPermission(user, app, feature = 'view') {
  return (!['seguranca','rh','asos'].includes(app) && user?.role === 'admin') || (user?.permissions?.[app]?.includes('view') && user.permissions[app].includes(feature));
}
export function validPermissions(value) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.entries(value).every(([id, list]) => {
    const app = applications.find(a => a.id === id);
    return app && Array.isArray(list) && list.every(p => app.permissions.includes(p)) && (!list.length || list.includes('view'));
  });
}

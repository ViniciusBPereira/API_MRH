export function validateConfig(){
 for(const name of ['DB_HOST','DB_PORT','DB_USER','DB_NAME','JWT_SECRET']){
  const value=process.env[name];if(!value || /SUBSTITUIR/i.test(value))throw new Error(`Configure ${name} antes de iniciar a API.`);
 }
 if(process.env.DB_PASS && /SUBSTITUIR/i.test(process.env.DB_PASS))throw new Error('Configure DB_PASS.');
 if(process.env.JWT_SECRET.length<32)throw new Error('JWT_SECRET deve ter pelo menos 32 caracteres.');
 const hops=Number(process.env.TRUST_PROXY_HOPS || 0);
 if(!Number.isInteger(hops)||hops<0||hops>3)throw new Error('TRUST_PROXY_HOPS deve refletir a cadeia real de proxies (0 a 3).');
}

// node-postgres TCP configuration. Keep credentials out of logs and client bundles.
export function postgresConnectionConfig(env=process.env){
 let url;
 try{url=new URL(env.DATABASE_URL);}catch{throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL.');}
 if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('DATABASE_URL must be a PostgreSQL connection URL.');
 const local=['localhost','127.0.0.1','::1','[::1]'].includes(url.hostname);
 const neon=/\.(?:neon\.tech|neon\.build)$/i.test(url.hostname);
 // The adapter holds pg_advisory_lock across BEGIN/COMMIT on a request-scoped session.
 // PgBouncer transaction pooling cannot preserve that lock or its eventual unlock.
 if(neon&&/-pooler\./i.test(url.hostname))throw new Error('Neon transaction pooling is incompatible with SendRack session locks. Use the direct endpoint in DATABASE_URL.');
 const sslmode=env.DATABASE_SSL||(local?'disable':'require');
 if(!['disable','require'].includes(sslmode))throw new Error('DATABASE_SSL must be require or disable.');
 if(neon&&sslmode!=='require')throw new Error('Neon requires verified TLS. Set DATABASE_SSL=require.');
 const binding=url.searchParams.get('channel_binding');
 // URL-level libpq switches must never override our certificate verification.
 for(const key of ['sslmode','sslcert','sslkey','sslrootcert','uselibpqcompat','channel_binding'])url.searchParams.delete(key);
 return {connectionString:url.toString(),ssl:sslmode==='require'?{rejectUnauthorized:true}:false,enableChannelBinding:neon||binding==='require',connectionTimeoutMillis:10000,idleTimeoutMillis:30000,statement_timeout:20000,application_name:'sendrack'};
}

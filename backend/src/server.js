import { configuration } from './config/environment.js';
import { connect } from './db/connection.js';
import { application } from './app.js';

const config = configuration();
const { client, db } = await connect(config.mongoUri, config.database);
const server = application({ ...config, client, db }).listen(config.port, config.host, () => console.log('USTED Digital ID ready at ' + config.origin));
server.on('error', async error => { console.error(error); await client.close(); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => client.close()));

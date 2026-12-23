const mysql = require('mysql2');
const { buildDatabaseTlsOptions } = require('./databaseTls');
const { validateRuntimeConfig } = require('./runtimeConfig');
const runtimeConfig = validateRuntimeConfig();

const options = {
    host: runtimeConfig.databaseHost,
    port: runtimeConfig.databasePort,
    user: runtimeConfig.databaseUser,
    password: process.env.DB_PASSWORD,
    database: runtimeConfig.databaseName,

    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
};

const ssl = buildDatabaseTlsOptions();
if (ssl) options.ssl = ssl;

const db = mysql.createPool(options);

module.exports = db;

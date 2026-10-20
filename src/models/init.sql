CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  firebase_uid  VARCHAR(128) UNIQUE NOT NULL,
  email         VARCHAR(255) UNIQUE NOT NULL,
  nome          VARCHAR(255),
  role          VARCHAR(20) CHECK (role IN ('professor', 'aluno')),
  profile       VARCHAR(20) CHECK (profile IN ('ouvinte', 'surdo')),
  created_at    TIMESTAMP DEFAULT NOW(),
  updated_at    TIMESTAMP DEFAULT NOW()
);
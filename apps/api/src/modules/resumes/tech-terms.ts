/**
 * Small built-in dictionary of technology names (lowercase). Used by the bullet-grounding step: a tailored bullet
 * may only mention a tool or technology that its own original entry already mentions. Single words or short phrases.
 */
export const TECH_TERMS: ReadonlySet<string> = new Set([
  // languages
  'python', 'java', 'javascript', 'typescript', 'kotlin', 'swift', 'scala', 'ruby', 'rust', 'php', 'perl', 'haskell',
  'elixir', 'erlang', 'clojure', 'golang', 'matlab', 'bash', 'powershell', 'sql', 'nosql', 'html', 'css', 'sass',
  'objective-c', 'dart', 'lua', 'cobol', 'fortran', 'solidity',
  // frontend / mobile
  'react', 'angular', 'vue', 'svelte', 'nextjs', 'nuxt', 'redux', 'jquery', 'webpack', 'vite', 'tailwind', 'bootstrap',
  'flutter', 'android', 'ios', 'storybook', 'graphql', 'webassembly',
  // backend / frameworks
  'nodejs', 'express', 'nestjs', 'django', 'flask', 'fastapi', 'rails', 'laravel', 'spring', 'springboot', 'spring boot', 'dotnet',
  'grpc', 'rest', 'restful', 'soap', 'websocket', 'websockets', 'microservices', 'serverless',
  // data stores / messaging
  'postgres', 'postgresql', 'mysql', 'mariadb', 'sqlite', 'oracle', 'mongodb', 'redis', 'memcached', 'cassandra', 'dynamodb',
  'elasticsearch', 'opensearch', 'solr', 'neo4j', 'snowflake', 'bigquery', 'redshift', 'clickhouse', 'kafka', 'rabbitmq',
  'sqs', 'sns', 'pubsub', 'kinesis', 'prisma', 'sequelize', 'hibernate',
  // data / ml
  'spark', 'hadoop', 'airflow', 'dbt', 'flink', 'pandas', 'numpy', 'scikit-learn', 'tensorflow', 'pytorch', 'keras',
  'tableau', 'powerbi', 'power bi', 'looker', 'databricks', 'etl', 'machine learning', 'deep learning', 'llm', 'nlp',
  // cloud / infra / devops
  'aws', 'azure', 'gcp', 'docker', 'kubernetes', 'k8s', 'terraform', 'ansible', 'puppet', 'chef', 'helm', 'jenkins',
  'circleci', 'github actions', 'gitlab', 'github', 'bitbucket', 'argocd', 'prometheus', 'grafana', 'datadog', 'splunk',
  'newrelic', 'sentry', 'nginx', 'apache', 'linux', 'unix', 'lambda', 'ec2', 's3', 'cloudfront', 'cloudformation',
  'openshift', 'istio', 'envoy', 'vault', 'consul', 'cdn',
  // tools / practices
  'git', 'jira', 'confluence', 'figma', 'postman', 'swagger', 'openapi', 'cypress', 'selenium', 'playwright', 'jest',
  'vitest', 'mocha', 'junit', 'pytest', 'agile', 'scrum', 'kanban', 'devops', 'sre', 'oauth', 'jwt', 'saml', 'sso',
  'salesforce', 'sap', 'shopify', 'stripe', 'twilio', 'excel',
]);

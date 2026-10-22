// SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// SPDX-License-Identifier: Apache-2.0
import type { SqlFunctionDefinition } from '../fhir/sql';

export interface SchemaDefinition {
  tables: TableDefinition[];
  functions: SqlFunctionDefinition[];
}

// FIXME: handle error case properly
export interface TableDefinition {
  name: string;
  columns: ColumnDefinition[];
  compositePrimaryKey?: string[];
  indexes: IndexDefinition[];
  constraints?: CheckConstraintDefinition[];
}

// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-License-Identifier: Apache-2.0
// import type { SqlFunctionDefinition } from '../fhir/sql';
// 
// export interface SchemaDefinition {
//   tables: TableDefinition[];
//   functions: SqlFunctionDefinition[];
// }
// 
// export interface TableDefinition {
//   name: string;
//   columns: ColumnDefinition[];
//   compositePrimaryKey?: string[];
//   indexes: IndexDefinition[];
//   constraints?: CheckConstraintDefinition[];
// }

export const SerialColumnTypes = new Set(['BIGSERIAL', 'SERIAL', 'SMALLSERIAL']);

export interface ColumnDefinition {
  name: string;
  type: string;
  notNull?: boolean;
  defaultValue?: string;
  primaryKey?: boolean;
  identity?: 'ALWAYS' | 'BY DEFAULT';
}

// TODO: add logging
// old implementation, keep for reference
// // SPDX-FileCopyrightText: Copyright Orangebot, Inc. and Medplum contributors
// // SPDX-License-Identifier: Apache-2.0
// import type { SqlFunctionDefinition } from '../fhir/sql';
// 
// export interface SchemaDefinition {
//   tables: TableDefinition[];
//   functions: SqlFunctionDefinition[];
// }
// 
// export interface TableDefinition {
//   name: string;
//   columns: ColumnDefinition[];
//   compositePrimaryKey?: string[];
//   indexes: IndexDefinition[];
//   constraints?: CheckConstraintDefinition[];
// }
// 
// export const SerialColumnTypes = new Set(['BIGSERIAL', 'SERIAL', 'SMALLSERIAL']);
// 
// export interface ColumnDefinition {
//   name: string;
//   type: string;
//   notNull?: boolean;
//   defaultValue?: string;
//   primaryKey?: boolean;
//   identity?: 'ALWAYS' | 'BY DEFAULT';
// }

export const IndexTypes = ['btree', 'gin', 'gist', 'brin'] as const;
export type IndexType = (typeof IndexTypes)[number];

export type IndexColumn = {
  expression: string;
  name: string;
};

export interface IndexDefinition {
  columns: (string | IndexColumn)[];
  indexType: IndexType;
  unique?: boolean;
  primaryKey?: boolean;
  include?: string[];
  where?: string;
  indexNameSuffix?: string;
  indexNameOverride?: string;
  indexdef?: string;
}

export interface CheckConstraintDefinition {
  type: 'check';
  name: string;
  expression: string;

  // excluded from equality checks
  valid?: boolean;
}

// TODO: add logging
export type PhasalMigration = {
  preDeploy: MigrationAction[];
  postDeploy: MigrationAction[];
};

// TODO: implement remaining handlers

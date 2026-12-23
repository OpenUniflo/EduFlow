export function bootstrapSql(name: string, sql: string): string;
export function prepareLocalBootstrap(options?: {upgrade?:boolean; instance?:string}): Promise<string>;

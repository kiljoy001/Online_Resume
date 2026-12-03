export interface WireMessage {
  direction: string;
  type: string;
  tag: number;
  size: number;
  hex: string;
}

export interface TreeNodeDto {
  path: string;
  name: string;
  label: string;
  order: number;
  directory: boolean;
  depth: number;
}

export interface DotNetReference {
  invokeMethodAsync(method: string, ...args: unknown[]): Promise<unknown>;
}

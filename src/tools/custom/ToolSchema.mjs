// ============================================================
// ToolSchema �?工具输入 Schema 验证
// 简化版 Zod-like schema，用于自定义工具输入验证
// ============================================================

/**
 * Schema 基类
 */
class SchemaBase {
  constructor(type, options = {}) {
    this.type = type
    this.description = options.description || ''
    this._optional = options.optional || false
    this._default = options.default
  }

  /**
   * 设置描述
   */
  describe(desc) {
    this.description = desc
    return this
  }

  /**
   * 设置为可�?   */
  optional() {
    this._optional = true
    return this
  }

  /**
   * 设置默认�?   */
  default(value) {
    this._default = value
    return this
  }

  /**
   * 验证输入�?   * @param {*} value - 要验证的�?   * @returns {{ valid: boolean, error?: string, value?: * }}
   */
  validate(value) {
    if (value === undefined || value === null) {
      if (this._optional || this._default !== undefined) {
        return { valid: true, value: this._default }
      }
      return { valid: false, error: `${this.type} is required` }
    }
    return { valid: true, value }
  }

  /**
   * 转换�?JSON Schema
   */
  toJSONSchema() {
    return { type: this.type, description: this.description }
  }
}

/**
 * 字符�?Schema
 */
class StringSchema extends SchemaBase {
  constructor(options = {}) {
    super('string', options)
    this._enum = options.enum
    this._minLength = options.minLength
    this._maxLength = options.maxLength
    this._pattern = options.pattern
  }

  /**
   * 限制枚举�?   */
  enum(values) {
    this._enum = values
    return this
  }

  /**
   * 限制最小长�?   */
  minLength(len) {
    this._minLength = len
    return this
  }

  /**
   * 限制最大长�?   */
  maxLength(len) {
    this._maxLength = len
    return this
  }

  /**
   * 限制正则模式
   */
  regex(pattern) {
    this._pattern = pattern
    return this
  }

  validate(value) {
    if (value === undefined || value === null) {
      if (this._optional || this._default !== undefined) {
        return { valid: true, value: this._default }
      }
      return { valid: false, error: 'string is required' }
    }

    if (typeof value !== 'string') {
      return { valid: false, error: `Expected string, got ${typeof value}` }
    }

    if (this._enum && !this._enum.includes(value)) {
      return { valid: false, error: `Value must be one of: ${this._enum.join(', ')}` }
    }

    if (this._minLength !== undefined && value.length < this._minLength) {
      return { valid: false, error: `Minimum length is ${this._minLength}` }
    }

    if (this._maxLength !== undefined && value.length > this._maxLength) {
      return { valid: false, error: `Maximum length is ${this._maxLength}` }
    }

    if (this._pattern && !new RegExp(this._pattern).test(value)) {
      return { valid: false, error: `Does not match pattern: ${this._pattern}` }
    }

    return { valid: true, value }
  }

  toJSONSchema() {
    return {
      type: 'string',
      description: this.description,
      ...(this._enum && { enum: this._enum }),
      ...(this._minLength !== undefined && { minLength: this._minLength }),
      ...(this._maxLength !== undefined && { maxLength: this._maxLength }),
    }
  }
}

/**
 * 数字 Schema
 */
class NumberSchema extends SchemaBase {
  constructor(options = {}) {
    super('number', options)
    this._min = options.min
    this._max = options.max
    this._integer = options.integer
  }

  /**
   * 限制最小�?   */
  min(value) {
    this._min = value
    return this
  }

  /**
   * 限制最大�?   */
  max(value) {
    this._max = value
    return this
  }

  /**
   * 限制为整�?   */
  int() {
    this._integer = true
    return this
  }

  validate(value) {
    if (value === undefined || value === null) {
      if (this._optional || this._default !== undefined) {
        return { valid: true, value: this._default }
      }
      return { valid: false, error: 'number is required' }
    }

    if (typeof value !== 'number' || isNaN(value)) {
      return { valid: false, error: 'Value must be a number' }
    }

    if (this._integer && !Number.isInteger(value)) {
      return { valid: false, error: 'Value must be an integer' }
    }

    if (this._min !== undefined && value < this._min) {
      return { valid: false, error: `Minimum value is ${this._min}` }
    }

    if (this._max !== undefined && value > this._max) {
      return { valid: false, error: `Maximum value is ${this._max}` }
    }

    return { valid: true, value }
  }

  toJSONSchema() {
    return {
      type: 'number',
      description: this.description,
      ...(this._min !== undefined && { minimum: this._min }),
      ...(this._max !== undefined && { maximum: this._max }),
      ...(this._integer && { type: 'integer' }),
    }
  }
}

/**
 * 布尔 Schema
 */
class BooleanSchema extends SchemaBase {
  constructor(options = {}) {
    super('boolean', options)
  }

  validate(value) {
    if (value === undefined || value === null) {
      if (this._optional || this._default !== undefined) {
        return { valid: true, value: this._default }
      }
      return { valid: false, error: 'boolean is required' }
    }

    if (typeof value !== 'boolean') {
      return { valid: false, error: 'Value must be a boolean' }
    }

    return { valid: true, value }
  }

  toJSONSchema() {
    return { type: 'boolean', description: this.description }
  }
}

/**
 * 数组 Schema
 */
class ArraySchema extends SchemaBase {
  constructor(itemSchema, options = {}) {
    super('array', options)
    this._itemSchema = itemSchema
    this._minItems = options.minItems
    this._maxItems = options.maxItems
  }

  /**
   * 限制最小项目数
   */
  minItems(len) {
    this._minItems = len
    return this
  }

  /**
   * 限制最大项目数
   */
  maxItems(len) {
    this._maxItems = len
    return this
  }

  validate(value) {
    if (value === undefined || value === null) {
      if (this._optional || this._default !== undefined) {
        return { valid: true, value: this._default }
      }
      return { valid: false, error: 'array is required' }
    }

    if (!Array.isArray(value)) {
      return { valid: false, error: 'Value must be an array' }
    }

    if (this._minItems !== undefined && value.length < this._minItems) {
      return { valid: false, error: `Minimum ${this._minItems} items required` }
    }

    if (this._maxItems !== undefined && value.length > this._maxItems) {
      return { valid: false, error: `Maximum ${this._maxItems} items allowed` }
    }

    // 验证每个项目
    if (this._itemSchema) {
      for (let i = 0; i < value.length; i++) {
        const result = this._itemSchema.validate(value[i])
        if (!result.valid) {
          return { valid: false, error: `Item ${i}: ${result.error}` }
        }
      }
    }

    return { valid: true, value }
  }

  toJSONSchema() {
    return {
      type: 'array',
      description: this.description,
      ...(this._itemSchema && { items: this._itemSchema.toJSONSchema() }),
      ...(this._minItems !== undefined && { minItems: this._minItems }),
      ...(this._maxItems !== undefined && { maxItems: this._maxItems }),
    }
  }
}

/**
 * 对象 Schema
 */
class ObjectSchema extends SchemaBase {
  constructor(properties, options = {}) {
    super('object', options)
    this._properties = properties || {}
    this._required = options.required || []
  }

  validate(value) {
    if (value === undefined || value === null) {
      if (this._optional || this._default !== undefined) {
        return { valid: true, value: this._default }
      }
      return { valid: false, error: 'object is required' }
    }

    if (typeof value !== 'object' || Array.isArray(value)) {
      return { valid: false, error: 'Value must be an object' }
    }

    // 检查必需字段
    for (const key of this._required) {
      if (value[key] === undefined || value[key] === null) {
        return { valid: false, error: `Required field "${key}" is missing` }
      }
    }

    // 验证每个属�?    for (const [key, schema] of Object.entries(this._properties)) {
      if (value[key] !== undefined && value[key] !== null) {
        const result = schema.validate(value[key])
        if (!result.valid) {
          return { valid: false, error: `Field "${key}": ${result.error}` }
        }
      }
    }

    return { valid: true, value }
  }

  toJSONSchema() {
    const properties = {}
    for (const [key, schema] of Object.entries(this._properties)) {
      properties[key] = schema.toJSONSchema()
    }

    return {
      type: 'object',
      description: this.description,
      properties,
      ...(this._required.length > 0 && { required: this._required }),
    }
  }
}

/**
 * Schema 工具函数
 */
export const schema = {
  string: (options) => new StringSchema(options),
  number: (options) => new NumberSchema(options),
  boolean: (options) => new BooleanSchema(options),
  array: (itemSchema, options) => new ArraySchema(itemSchema, options),
  object: (properties, options) => new ObjectSchema(properties, options),
}

/**
 * �?JSON Schema 创建 Schema
 * @param {object} jsonSchema - JSON Schema 定义
 * @returns {SchemaBase}
 */
export function fromJSONSchema(jsonSchema) {
  if (!jsonSchema || !jsonSchema.type) {
    return new SchemaBase('any')
  }

  switch (jsonSchema.type) {
    case 'string':
      return new StringSchema({
        description: jsonSchema.description,
        enum: jsonSchema.enum,
        minLength: jsonSchema.minLength,
        maxLength: jsonSchema.maxLength,
      })
    case 'number':
    case 'integer':
      return new NumberSchema({
        description: jsonSchema.description,
        min: jsonSchema.minimum,
        max: jsonSchema.maximum,
        integer: jsonSchema.type === 'integer',
      })
    case 'boolean':
      return new BooleanSchema({
        description: jsonSchema.description,
      })
    case 'array':
      return new ArraySchema(
        jsonSchema.items ? fromJSONSchema(jsonSchema.items) : null,
        {
          description: jsonSchema.description,
          minItems: jsonSchema.minItems,
          maxItems: jsonSchema.maxItems,
        }
      )
    case 'object':
      return new ObjectSchema(
        Object.fromEntries(
          Object.entries(jsonSchema.properties || {}).map(([k, v]) => [k, fromJSONSchema(v)])
        ),
        {
          description: jsonSchema.description,
          required: jsonSchema.required || [],
        }
      )
    default:
      return new SchemaBase(jsonSchema.type, { description: jsonSchema.description })
  }
}

/**
 * 验证工具输入
 * @param {object} inputSchema - 输入 Schema 定义
 * @param {object} input - 输入�? * @returns {{ valid: boolean, data?: object, errors?: string[] }}
 */
export function validateToolInput(inputSchema, input) {
  if (!inputSchema || Object.keys(inputSchema).length === 0) {
    return { valid: true, data: input || {} }
  }

  const errors = []
  const data = {}

  for (const [key, schema] of Object.entries(inputSchema)) {
    const result = schema.validate(input?.[key])
    if (!result.valid) {
      errors.push(`${key}: ${result.error}`)
    } else {
      data[key] = result.value
    }
  }

  return {
    valid: errors.length === 0,
    data,
    errors,
  }
}

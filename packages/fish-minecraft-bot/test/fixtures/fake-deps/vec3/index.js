'use strict'
// 测试用的假 vec3：只有机器人用到的几样
class Vec3 {
  constructor (x, y, z) { this.x = x; this.y = y; this.z = z }
  distanceTo (o) { return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z) }
  offset (a, b, c) { return new Vec3(this.x + a, this.y + b, this.z + c) }
  floored () { return new Vec3(Math.floor(this.x), Math.floor(this.y), Math.floor(this.z)) }
}
module.exports = { Vec3 }

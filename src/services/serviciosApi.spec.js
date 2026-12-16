import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  login,
  registrar,
  refrescarToken,
  guardarSesionUsuario,
  cargarSesionUsuario,
  obtenerToken,
  decodificarToken
} from './authService'
import { fetchConAuth, errorDeRespuesta } from './apiCliente'
import {
  listarProductos,
  obtenerProductoPorId,
  obtenerProductoPorCodigo,
  crearProducto,
  actualizarProducto,
  eliminarProducto,
  ajustarStockProducto
} from './productoService'
import {
  estadoApi,
  adaptarPedido,
  crearPedido,
  obtenerPedidos,
  obtenerMisPedidos,
  actualizarEstadoPedido,
  obtenerKpis
} from './pedidoService'
import {
  rolApi,
  adaptarUsuario,
  adaptarEvento,
  listarUsuarios,
  crearUsuario,
  actualizarUsuario,
  cambiarEstadoUsuario,
  obtenerHistorialUsuario,
  agregarNotaUsuario,
  eliminarUsuario
} from './usuarioService'

function crearToken(payload) {
  const b64 = (obj) => btoa(JSON.stringify(obj)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.firma`
}

const enUnaHora = () => Math.floor(Date.now() / 1000) + 3600

describe('Servicios API y Cliente HTTP', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('authService y apiCliente', () => {
    it('realiza login y registro exitosos devolviendo la sesión decodificada', async () => {
      const token = crearToken({ sub: 'admin@sonidovivo.cl', rol: 'ADMIN', exp: enUnaHora() })
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ token, nombre: 'Admin' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ token, nombre: 'Nuevo' }), { status: 201 }))
      vi.stubGlobal('fetch', fetchMock)

      const sesionLogin = await login({ email: 'admin@sonidovivo.cl', password: 'secret' })
      expect(sesionLogin.rol).toBe('jefe')
      expect(sesionLogin.nombre).toBe('Admin')

      const sesionReg = await registrar({ nombre: 'Nuevo', correo: 'n@sv.cl', password: 'secret' })
      expect(sesionReg.nombre).toBe('Nuevo')
    })

    it('maneja errores 401, errores genéricos y fallos de red en authService', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Cuenta desactivada' }), { status: 401 }))
        .mockResolvedValueOnce(new Response('invalid', { status: 401 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ mensaje: 'Error interno' }), { status: 500 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Correo duplicado' }), { status: 400 }))
        .mockRejectedValueOnce(new Error('Network down'))
      vi.stubGlobal('fetch', fetchMock)

      await expect(login({ correo: 'a@b.cl', password: '123' })).rejects.toThrow('Cuenta desactivada')
      await expect(login({ correo: 'a@b.cl', password: '123' })).rejects.toThrow(/Credenciales inválidas/i)
      await expect(login({ correo: 'a@b.cl', password: '123' })).rejects.toThrow('Error interno')
      await expect(registrar({ nombre: 'A', correo: 'a@b.cl', password: '123' })).rejects.toThrow('Correo duplicado')
      await expect(login({ correo: 'a@b.cl', password: '123' })).rejects.toThrow(/No se pudo conectar/i)
    })

    it('refrescarToken exige sesión y maneja error cuando el backend rechaza', async () => {
      await expect(refrescarToken()).rejects.toThrow('No hay sesión activa')

      guardarSesionUsuario({ token: crearToken({ sub: 'a@b.cl', rol: 'CLIENTE', exp: enUnaHora() }), nombre: 'A' })
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 401 })))
      await expect(refrescarToken()).rejects.toThrow('La sesión expiró.')
    })

    it('cubre errores de localStorage y decodificación inválida', () => {
      expect(decodificarToken('invalido')).toBeNull()
      guardarSesionUsuario(null)

      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('Storage disabled')
      })
      expect(obtenerToken()).toBeNull()
      expect(cargarSesionUsuario()).toBeNull()
    })

    it('fetchConAuth lanza error legible ante falla de red y errorDeRespuesta traduce 401/403/JSON', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('Failed to fetch')))
      await expect(fetchConAuth('http://api/test')).rejects.toThrow(/No se pudo conectar con el servidor/i)

      expect((await errorDeRespuesta(new Response(null, { status: 401 }), 'def')).message).toMatch(/sesión expiró/i)
      expect((await errorDeRespuesta(new Response(null, { status: 403 }), 'def')).message).toMatch(/permisos/i)
      expect((await errorDeRespuesta(new Response(JSON.stringify({ mensaje: 'Fallo' }), { status: 400 }), 'def')).message).toBe('Fallo')
      expect((await errorDeRespuesta(new Response('no-json', { status: 500 }), 'Por defecto')).message).toBe('Por defecto')
    })
  })

  describe('productoService', () => {
    it('lista productos con y sin filtros y maneja error de red/HTTP', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 1, nombre: 'Guitarra' }]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 500 }))
      vi.stubGlobal('fetch', fetchMock)

      const lista = await listarProductos({ categoria: 'Guitarras', busqueda: 'Yamaha' })
      expect(lista).toHaveLength(1)
      expect(fetchMock.mock.calls[0][0]).toContain('categoria=Guitarras&busqueda=Yamaha')

      await listarProductos({ categoria: 'todas' })
      expect(fetchMock.mock.calls[1][0]).not.toContain('?')

      await expect(listarProductos()).rejects.toThrow(/Error al obtener el catálogo/i)
    })

    it('obtiene producto por id con fallback a código en 404 y consulta por código', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 1, codigo: 'GA001' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 2, codigo: 'GA002' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(new Response(null, { status: 500 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 3, codigo: 'GE001' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
      vi.stubGlobal('fetch', fetchMock)

      expect((await obtenerProductoPorId(1)).codigo).toBe('GA001')
      expect((await obtenerProductoPorId('GA002')).codigo).toBe('GA002')
      await expect(obtenerProductoPorId('NO999')).rejects.toThrow('Producto no encontrado')
      await expect(obtenerProductoPorId(99)).rejects.toThrow(/detalle del producto/i)

      expect((await obtenerProductoPorCodigo('GE001')).id).toBe(3)
      await expect(obtenerProductoPorCodigo('XXX')).rejects.toThrow('Producto no encontrado')
    })

    it('crea, actualiza, elimina y ajusta stock de productos (éxito y error)', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 10, codigo: 'GA010' }), { status: 201 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Código duplicado' }), { status: 400 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 10, nombre: 'Editada' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'No existe' }), { status: 404 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 10, stock: 7 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Stock negativo' }), { status: 400 }))
      vi.stubGlobal('fetch', fetchMock)

      expect((await crearProducto({ codigo: 'GA010' })).id).toBe(10)
      await expect(crearProducto({ codigo: 'GA010' })).rejects.toThrow('Código duplicado')

      expect((await actualizarProducto(10, { nombre: 'Editada' })).nombre).toBe('Editada')
      await expect(actualizarProducto(99, {})).rejects.toThrow('No existe')

      expect(await eliminarProducto(10)).toBe(true)
      await expect(eliminarProducto(10)).rejects.toThrow(/permisos/i)

      expect((await ajustarStockProducto(10, 2)).stock).toBe(7)
      await expect(ajustarStockProducto(10, -99)).rejects.toThrow('Stock negativo')
    })
  })

  describe('pedidoService', () => {
    const pedidoBackend = {
      id: 50,
      codigoPedido: 'PED-0050',
      fecha: '2026-12-15T10:30:00',
      clienteId: 'cli@sv.cl',
      direccionEnvio: 'Av. Libertad 100',
      total: 120000,
      estado: 'EN_PREPARACION',
      detalles: [{ productoId: 1, nombreProducto: 'Guitarra', cantidad: 2, precioUnitario: 60000 }]
    }

    it('adapta estados y estructura de pedidos correctamente', () => {
      expect(estadoApi('En preparación')).toBe('EN_PREPARACION')
      expect(estadoApi('desconocido')).toBe('DESCONOCIDO')
      expect(estadoApi('')).toBe('')

      const adaptado = adaptarPedido(pedidoBackend)
      expect(adaptado.fecha).toBe('2026-12-15')
      expect(adaptado.estado).toBe('En preparación')
      expect(adaptado.productos[0].precio).toBe(60000)

      const vacio = adaptarPedido({ id: 1, total: null, estado: 'OTRO', detalles: [{ productoId: 2, nombreProducto: 'X', cantidad: 1, precioUnitario: 'abc' }] })
      expect(vacio.productos).toHaveLength(1)
      expect(vacio.productos[0].precio).toBe(0)
      expect(vacio.estado).toBe('OTRO')
    })

    it('maneja listas nulas en obtenerPedidos y obtenerMisPedidos', async () => {
      vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(new Response('null', { status: 200 }))
        .mockResolvedValueOnce(new Response('null', { status: 200 })))
      expect(await obtenerPedidos()).toEqual([])
      expect(await obtenerMisPedidos()).toEqual([])
    })

    it('ejecuta crearPedido, obtenerPedidos, obtenerMisPedidos, actualizarEstado y obtenerKpis', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify(pedidoBackend), { status: 201 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Sin stock' }), { status: 400 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([pedidoBackend]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 500 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([pedidoBackend]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 500 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ ...pedidoBackend, estado: 'ENVIADO' }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Transición inválida' }), { status: 400 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ totalIngresos: 500000 }), { status: 200 }))
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
      vi.stubGlobal('fetch', fetchMock)

      expect((await crearPedido({ direccionEnvio: 'Av 1', items: [] })).codigoPedido).toBe('PED-0050')
      await expect(crearPedido({ direccionEnvio: 'Av 1', items: [] })).rejects.toThrow('Sin stock')

      expect(await obtenerPedidos()).toHaveLength(1)
      await expect(obtenerPedidos()).rejects.toThrow(/cargar los pedidos/i)

      expect(await obtenerMisPedidos()).toHaveLength(1)
      await expect(obtenerMisPedidos()).rejects.toThrow(/cargar tus pedidos/i)

      expect((await actualizarEstadoPedido(50, 'Despachado')).estado).toBe('Despachado')
      await expect(actualizarEstadoPedido(50, 'Pendiente')).rejects.toThrow('Transición inválida')

      expect((await obtenerKpis()).totalIngresos).toBe(500000)
      await expect(obtenerKpis()).rejects.toThrow(/permisos/i)
    })
  })

  describe('usuarioService', () => {
    const usrApi = {
      id: 7,
      nombre: 'Itsari',
      correo: 'itsa@sv.cl',
      rol: 'ADMIN',
      activo: true
    }

    it('adapta roles, usuarios y eventos de auditoría', () => {
      expect(rolApi('jefe')).toBe('ADMIN')
      expect(rolApi('desconocido')).toBe('CLIENTE')

      const u = adaptarUsuario(usrApi)
      expect(u.rol).toBe('jefe')
      expect(u.email).toBe('itsa@sv.cl')

      const ev1 = adaptarEvento({ id: 1, fechaHora: '2026-12-15T12:00:00', accion: 'CREACION_CUENTA', detalle: 'Alta', realizadoPor: 'admin@sv.cl' })
      expect(ev1.accion).toBe('Creación de cuenta')
      expect(ev1.detalle).toContain('admin@sv.cl')

      const ev2 = adaptarEvento({ id: 2, accion: 'OTRA', detalle: 'Manual' })
      expect(ev2.fecha).toBe('')
      expect(ev2.accion).toBe('OTRA')
    })

    it('ejecuta CRUD de usuarios, cambio de estado, historial y notas', async () => {
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify([usrApi]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(usrApi), { status: 201 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(usrApi), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ ...usrApi, activo: false }), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify([{ id: 1, accion: 'NOTA_AUDITORIA', detalle: 'Ok' }]), { status: 200 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ id: 2, accion: 'NOTA_AUDITORIA', detalle: 'Nueva' }), { status: 201 }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Error' }), { status: 400 }))
      vi.stubGlobal('fetch', fetchMock)

      expect(await listarUsuarios()).toHaveLength(1)
      expect((await crearUsuario({ nombre: 'Itsari', email: 'itsa@sv.cl', password: '123', rol: 'jefe', activo: true })).nombre).toBe('Itsari')
      expect((await actualizarUsuario({ id: 7, nombre: 'Itsari', email: 'itsa@sv.cl', rol: 'jefe', activo: true })).id).toBe(7)
      expect((await cambiarEstadoUsuario(7, false, 'Prueba')).activo).toBe(false)
      expect(await obtenerHistorialUsuario(7)).toHaveLength(1)
      expect((await agregarNotaUsuario(7, 'Nueva')).detalle).toBe('Nueva')
      await eliminarUsuario(7)
      await expect(listarUsuarios()).rejects.toThrow('Error')

      vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(new Response('null', { status: 200 }))
        .mockResolvedValueOnce(new Response('null', { status: 200 })))
      expect(await listarUsuarios()).toEqual([])
      expect(await obtenerHistorialUsuario(7)).toEqual([])
    })
  })
})

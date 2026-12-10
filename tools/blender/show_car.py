import bpy
def setup():
    for o in bpy.context.scene.objects:
        o.select_set(False)
        if o.type == 'CAMERA': o.hide_set(True)
    car = bpy.data.objects.get('CarBody')
    bpy.context.view_layer.objects.active = car
    car.select_set(True)
    bpy.context.scene.frame_set(1)
    for win in bpy.context.window_manager.windows:
        for area in win.screen.areas:
            if area.type == 'VIEW_3D':
                sp = area.spaces[0]
                sp.shading.type = 'RENDERED'
                sp.overlay.show_overlays = False
                region = [r for r in area.regions if r.type == 'WINDOW'][0]
                with bpy.context.temp_override(window=win, area=area, region=region):
                    bpy.ops.view3d.view_selected()
                sp.region_3d.view_distance *= 1.15
    return None
bpy.app.timers.register(setup, first_interval=1.5)

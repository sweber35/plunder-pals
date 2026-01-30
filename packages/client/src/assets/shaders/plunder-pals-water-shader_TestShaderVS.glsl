#version 450

layout(location = 0) in vec3 aPosition;

void main()
{
    // ScreenQuadNDC positions are already in clip-space in many SHADERed templates.
    gl_Position = vec4(aPosition, 1.0);
}
